use serde::Deserialize;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// Tailscale answers local IPC calls in well under a second; this cap keeps a
// hung or unresponsive `tailscale.exe` from blocking the caller forever.
const PROCESS_TIMEOUT: Duration = Duration::from_secs(2);

// Largest stdout or stderr kept from one Tailscale call. A big tailnet's
// `status --json` is a few hundred KB; anything past this is treated as broken.
const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TailscaleStatus {
    pub backend_state: String,
    pub dns_name: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RootRoute {
    Vacant,
    Proxy(String),
    Other,
}

#[derive(Deserialize)]
struct StatusFile {
    #[serde(rename = "BackendState")]
    backend_state: Option<String>,
    #[serde(rename = "Self")]
    node: Option<Node>,
    #[serde(rename = "MagicDNSSuffix")]
    magic_dns_suffix: Option<String>,
}

#[derive(Deserialize)]
struct Node {
    #[serde(rename = "DNSName")]
    dns_name: Option<String>,
    #[serde(rename = "HostName")]
    host_name: Option<String>,
}

pub fn find_cli() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    for env in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(env) {
            candidates.push(PathBuf::from(root).join("Tailscale").join("tailscale.exe"));
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(
            PathBuf::from(local)
                .join("Programs")
                .join("Tailscale")
                .join("tailscale.exe"),
        );
    }
    if let Some(found) = candidates.into_iter().find(|path| path.is_file()) {
        return Some(found);
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join("tailscale.exe"))
        .find(|path| path.is_file())
}

pub fn status(cli: &Path) -> Result<TailscaleStatus, String> {
    let output = capture(cli, &["status", "--json"])?;
    if !output.status.success() {
        return Err(failure("Tailscale isn't reachable. Start it and try again.", &output));
    }
    let body = String::from_utf8_lossy(&output.stdout);
    parse_status(&body)
}

pub fn serve_set(cli: &Path, port: u16) -> Result<(), String> {
    let target = format!("http://127.0.0.1:{port}");
    let output = capture(cli, &["serve", "--bg", "--set-path", "/", &target])?;
    if !output.status.success() {
        return Err(failure("Couldn't share Swapper through Tailscale. Try again.", &output));
    }
    Ok(())
}

pub fn root_route(cli: &Path, dns_name: &str) -> Result<RootRoute, String> {
    let output = capture(cli, &["serve", "status", "--json"])?;
    if !output.status.success() {
        return Err(failure("Couldn't read Tailscale routes. Try again.", &output));
    }
    parse_root_route(&String::from_utf8_lossy(&output.stdout), dns_name)
}

fn parse_root_route(body: &str, dns_name: &str) -> Result<RootRoute, String> {
    if body.trim().is_empty() || body.trim() == "null" {
        return Ok(RootRoute::Vacant);
    }
    let config: serde_json::Value = serde_json::from_str(body)
        .map_err(|e| { eprintln!("Tailscale routes unreadable: {e}"); "Tailscale sent something unreadable. Try again.".to_string() })?;
    let Some(web) = config.get("Web") else {
        return Ok(RootRoute::Vacant);
    };
    let web = web.as_object().ok_or("Tailscale sent something unreadable. Try again.")?;
    let host_port = format!("{}:443", dns_name.trim_end_matches('.'));
    let Some((_, server)) = web.iter().find(|(key, _)| key.eq_ignore_ascii_case(&host_port)) else {
        return Ok(RootRoute::Vacant);
    };
    let Some(root) = server.get("Handlers").and_then(|handlers| handlers.get("/")) else {
        return Ok(RootRoute::Vacant);
    };
    Ok(match root.get("Proxy").and_then(|proxy| proxy.as_str()) {
        Some(proxy) => RootRoute::Proxy(proxy.to_string()),
        None => RootRoute::Other,
    })
}

pub fn proxy_target(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

pub fn serve_off(cli: &Path) -> Result<(), String> {
    let output = capture(cli, &["serve", "--set-path", "/", "off"])?;
    if !output.status.success() {
        let text = describe(&output);
        if text.contains("does not exist") {
            return Ok(());
        }
        return Err(failure("Couldn't remove the Tailscale route. Try again.", &output));
    }
    Ok(())
}

pub fn address_for(dns_name: &str) -> Option<String> {
    let host = dns_name.trim().trim_end_matches('.');
    if host.is_empty() || !host.contains('.') {
        return None;
    }
    Some(format!("https://{host}"))
}

pub fn parse_status(body: &str) -> Result<TailscaleStatus, String> {
    let parsed: StatusFile =
        serde_json::from_str(body).map_err(|e| { eprintln!("Tailscale status unreadable: {e}"); "Tailscale sent something unreadable. Try again.".to_string() })?;
    let backend_state = parsed
        .backend_state
        .filter(|state| !state.trim().is_empty())
        .ok_or("Tailscale didn't report its state. Try again.")?;
    let node = parsed.node;
    let dns_name = node
        .as_ref()
        .and_then(|node| node.dns_name.as_deref())
        .map(|name| name.trim().trim_end_matches('.').to_string())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            let host = node.as_ref()?.host_name.as_deref()?.trim();
            if host.is_empty() {
                return None;
            }
            let suffix_source = parsed.magic_dns_suffix?;
            let suffix = suffix_source.trim().trim_end_matches('.');
            if suffix.is_empty() {
                return None;
            }
            Some(format!("{}.{}", host.to_lowercase(), suffix))
        });
    Ok(TailscaleStatus {
        backend_state,
        dns_name,
    })
}

fn capture(cli: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = Command::new(cli);
    command.args(args).creation_flags(CREATE_NO_WINDOW);
    run_bounded(command, PROCESS_TIMEOUT, MAX_OUTPUT_BYTES)
}

/// Why a captured pipe could not be returned.
#[derive(Debug, PartialEq, Eq)]
struct OutputTooLarge;

/// Windows Job Object configured with `KILL_ON_JOB_CLOSE` so terminating or
/// dropping it ends the child and any descendants holding inherited pipes.
struct JobObject(windows_sys::Win32::Foundation::HANDLE);

impl JobObject {
    fn create() -> Option<Self> {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::{
            CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                std::ptr::addr_of!(info).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                CloseHandle(handle);
                return None;
            }
            Some(Self(handle))
        }
    }

    fn assign(&self, child: &std::process::Child) -> bool {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle()) != 0 }
    }

    fn terminate(&self) {
        use windows_sys::Win32::System::JobObjects::TerminateJobObject;
        unsafe {
            TerminateJobObject(self.0, 1);
        }
    }
}

impl Drop for JobObject {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

// Runs a command and returns its output, killing the process tree and failing
// if it does not exit, and its pipes do not close, within `timeout`. Output is
// drained on helper threads, because a child that writes more than the OS pipe
// buffer would otherwise block before it exits and look like a hang (for
// example a large `tailscale status --json`). Each pipe keeps at most
// `max_bytes`; more fails the call instead of growing memory without bound.
// Both reader threads are joined on every exit path so timeouts never leak
// blocked readers or buffered output.
fn run_bounded(mut command: Command, timeout: Duration, max_bytes: usize) -> Result<Output, String> {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| { eprintln!("Tailscale run failed: {e}"); "Couldn't run Tailscale. Check it's installed.".to_string() })?;
    let job = JobObject::create().filter(|job| job.assign(&child));
    let cancel = Arc::new(AtomicBool::new(false));
    let (sender, pipes) = mpsc::channel();
    let stdout_thread = drain(child.stdout.take(), max_bytes, true, Arc::clone(&cancel), sender.clone());
    let stderr_thread = drain(child.stderr.take(), max_bytes, false, Arc::clone(&cancel), sender);

    let abort_and_join = |child: &mut std::process::Child,
                          stdout_thread: thread::JoinHandle<()>,
                          stderr_thread: thread::JoinHandle<()>| {
        cancel.store(true, Ordering::SeqCst);
        if let Some(job) = &job {
            job.terminate();
        }
        let _ = child.kill();
        let _ = child.wait();
        join_readers(stdout_thread, stderr_thread, job.is_none());
    };

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {}
            Err(e) => {
                abort_and_join(&mut child, stdout_thread, stderr_thread);
                return Err({ eprintln!("Tailscale run failed: {e}"); "Couldn't run Tailscale. Check it's installed.".to_string() });
            }
        }
        if Instant::now() >= deadline {
            abort_and_join(&mut child, stdout_thread, stderr_thread);
            return Err(TIMEOUT_MESSAGE.into());
        }
        thread::sleep(Duration::from_millis(20));
    };
    // A grandchild that inherited a pipe handle can keep it open after the
    // child exits, so the readers also have to finish before the deadline.
    // On timeout, terminating the job closes inherited write ends so both
    // readers reach EOF and exit before we return.
    let (mut stdout, mut stderr) = (None, None);
    while stdout.is_none() || stderr.is_none() {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let Ok((is_stdout, captured)) = pipes.recv_timeout(remaining) else {
            abort_and_join(&mut child, stdout_thread, stderr_thread);
            return Err(TIMEOUT_MESSAGE.into());
        };
        let Ok(bytes) = captured else {
            abort_and_join(&mut child, stdout_thread, stderr_thread);
            eprintln!("Tailscale output exceeded {max_bytes} bytes");
            return Err("Tailscale sent more output than expected. Update Tailscale and try again.".into());
        };
        if is_stdout {
            stdout = Some(bytes);
        } else {
            stderr = Some(bytes);
        }
    }
    join_readers(stdout_thread, stderr_thread, false);
    Ok(Output {
        status,
        stdout: stdout.unwrap_or_default(),
        stderr: stderr.unwrap_or_default(),
    })
}

fn join_readers(
    stdout_thread: thread::JoinHandle<()>,
    stderr_thread: thread::JoinHandle<()>,
    cancel_io: bool,
) {
    for handle in [stdout_thread, stderr_thread] {
        if cancel_io {
            use std::os::windows::io::AsRawHandle;
            unsafe {
                windows_sys::Win32::System::IO::CancelSynchronousIo(handle.as_raw_handle());
            }
        }
        let _ = handle.join();
    }
}

const TIMEOUT_MESSAGE: &str = "Tailscale didn't answer. Start it and try again.";

// Reads a child pipe to EOF on its own thread so the child never blocks on a
// full pipe buffer while `run_bounded` waits for it to exit. Bytes past
// `max_bytes` are read and discarded so the child can still finish.
fn drain(
    pipe: Option<impl Read + Send + 'static>,
    max_bytes: usize,
    is_stdout: bool,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    sender: mpsc::Sender<(bool, Result<Vec<u8>, OutputTooLarge>)>,
) -> thread::JoinHandle<()> {
    use std::sync::atomic::Ordering;
    thread::spawn(move || {
        let mut buffer = Vec::new();
        let mut too_large = false;
        if let Some(mut pipe) = pipe {
            let mut chunk = [0u8; 8192];
            while !cancel.load(Ordering::SeqCst) {
                match pipe.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(read) if !too_large && buffer.len() + read <= max_bytes => {
                        buffer.extend_from_slice(&chunk[..read]);
                    }
                    Ok(_) => {
                        too_large = true;
                        buffer = Vec::new();
                    }
                }
            }
        }
        let captured = if too_large { Err(OutputTooLarge) } else { Ok(buffer) };
        let _ = sender.send((is_stdout, captured));
    })
}

fn describe(output: &Output) -> String {
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    text.trim().to_string()
}

fn failure(prefix: &str, output: &Output) -> String {
    let detail = describe(output);
    if !detail.is_empty() { eprintln!("Tailscale failed: {detail}"); }
    prefix.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_magic_dns_name_from_status() {
        let body = r#"{"BackendState":"Running","Self":{"DNSName":"gaming-pc.tailnet.ts.net.","HostName":"GAMING-PC"},"MagicDNSSuffix":"tailnet.ts.net"}"#;
        let status = parse_status(body).unwrap();
        assert_eq!(status.backend_state, "Running");
        assert_eq!(status.dns_name.as_deref(), Some("gaming-pc.tailnet.ts.net"));
    }

    #[test]
    fn falls_back_to_host_and_suffix_when_dns_name_is_missing() {
        let body = r#"{"BackendState":"Running","Self":{"HostName":"GAMING-PC"},"MagicDNSSuffix":"tailnet.ts.net."}"#;
        let status = parse_status(body).unwrap();
        assert_eq!(status.dns_name.as_deref(), Some("gaming-pc.tailnet.ts.net"));
    }

    #[test]
    fn rejects_addresses_without_a_domain() {
        assert_eq!(address_for("gaming-pc"), None);
        assert_eq!(
            address_for("gaming-pc.tailnet.ts.net."),
            Some("https://gaming-pc.tailnet.ts.net".to_string())
        );
    }

    #[test]
    fn reads_only_the_node_https_root_route() {
        let body = r#"{"Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:1234"},"/other":{"Proxy":"http://127.0.0.1:9999"}}},"pc.tail.ts.net:80":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8888"}}}}}"#;
        assert_eq!(parse_root_route(body, "pc.tail.ts.net").unwrap(), RootRoute::Proxy(proxy_target(1234)));
        assert_eq!(parse_root_route(body, "different.tail.ts.net").unwrap(), RootRoute::Vacant);
    }

    #[test]
    fn preserves_non_proxy_root_and_rejects_unreadable_status() {
        let body = r#"{"Web":{"pc.tail.ts.net:443":{"Handlers":{"/":{"Path":"C:\\site"}}}}}"#;
        assert_eq!(parse_root_route(body, "pc.tail.ts.net").unwrap(), RootRoute::Other);
        assert!(parse_root_route("not json", "pc.tail.ts.net").is_err());
        assert_eq!(parse_root_route("{}", "pc.tail.ts.net").unwrap(), RootRoute::Vacant);
    }

    #[test]
    fn captures_output_from_a_command_that_finishes() {
        let mut command = Command::new("cmd");
        command.args(["/C", "echo", "swapper-ok"]);
        let output = run_bounded(command, Duration::from_secs(2), MAX_OUTPUT_BYTES).unwrap();
        assert!(output.status.success());
        assert!(String::from_utf8_lossy(&output.stdout).contains("swapper-ok"));
    }

    #[test]
    fn captures_output_larger_than_the_pipe_buffer() {
        // ~360 KB, well beyond the OS pipe buffer. If the runner does not drain
        // the pipes while the child is running, the child blocks on write, never
        // exits, and this fails as a timeout.
        let mut command = Command::new("cmd");
        command.args([
            "/C",
            "for /L %i in (1,1,20000) do @echo 0123456789abcdef",
        ]);
        let output = run_bounded(command, Duration::from_secs(5), MAX_OUTPUT_BYTES).expect("large output must not time out");
        assert!(output.status.success());
        assert!(
            output.stdout.len() > 300_000,
            "expected the full output, got {} bytes",
            output.stdout.len()
        );
    }

    #[test]
    fn a_command_that_hangs_is_killed_within_the_timeout() {
        // `ping -n 6` keeps the process alive for roughly five seconds; the
        // bounded runner must give up long before that.
        let mut command = Command::new("cmd");
        command.args(["/C", "ping", "-n", "6", "127.0.0.1"]);
        let started = Instant::now();
        let result = run_bounded(command, Duration::from_millis(300), MAX_OUTPUT_BYTES);
        assert!(result.is_err(), "A hung command must time out");
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "Timing out must be bounded, took {:?}",
            started.elapsed()
        );
    }

    #[test]
    fn output_past_the_byte_cap_is_an_explicit_error() {
        let mut command = Command::new("cmd");
        command.args([
            "/C",
            "for /L %i in (1,1,2000) do @echo 0123456789abcdef",
        ]);
        let error = run_bounded(command, Duration::from_secs(5), 1024)
            .expect_err("output past the cap must fail");
        assert!(error.contains("more output than expected"), "{error}");
    }

    #[test]
    fn an_inherited_pipe_cannot_outlive_the_deadline() {
        // `start /b` leaves ping holding the inherited stdout handle for about
        // five seconds after cmd itself exits.
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "/b", "ping", "-n", "6", "127.0.0.1"]);
        let started = Instant::now();
        let result = run_bounded(command, Duration::from_millis(500), MAX_OUTPUT_BYTES);
        assert!(result.is_err(), "A held pipe must time out");
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "Timing out must be bounded, took {:?}",
            started.elapsed()
        );
    }
}
