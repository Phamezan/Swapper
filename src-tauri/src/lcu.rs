use base64::Engine;
use std::fs::OpenOptions;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::{
    client_async_tls_with_config, Connector, MaybeTlsStream, WebSocketStream,
};

static LOCKFILE_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);
static LAST_PROCESS_SCAN: Mutex<Option<Instant>> = Mutex::new(None);
static SCANNED_ENDPOINT: Mutex<Option<(u32, LcuEndpoint)>> = Mutex::new(None);

const PROCESS_SCAN_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LcuEndpoint {
    pub port: u16,
    pub password: String,
    pub protocol: String,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn parse_lockfile(body: &str) -> Option<(u32, LcuEndpoint)> {
    let line = body.lines().next()?.trim();
    let mut parts = line.split(':');
    let name = parts.next()?.trim();
    let pid: u32 = parts.next()?.trim().parse().ok()?;
    let port: u16 = parts.next()?.trim().parse().ok()?;
    let password = parts.next()?.trim();
    let protocol = parts.next()?.trim();
    // Riot writes `LeagueClient`; some builds write `LeagueClientUx`.
    if !(name.eq_ignore_ascii_case("LeagueClient") || name.eq_ignore_ascii_case("LeagueClientUx"))
        || pid == 0
        || port == 0
        || password.is_empty()
        || protocol.is_empty()
    {
        return None;
    }
    Some((
        pid,
        LcuEndpoint {
            port,
            password: password.to_string(),
            protocol: protocol.to_string(),
        },
    ))
}

pub fn lockfile_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let root = PathBuf::from(local).join("Riot Games");
        candidates.push(root.join("League of Legends").join("lockfile"));
        candidates.push(root.join("LeagueOfLegends").join("lockfile"));
    }
    for base in [
        PathBuf::from(r"C:\Riot Games"),
        PathBuf::from(r"C:\Program Files\Riot Games"),
        PathBuf::from(r"C:\Program Files (x86)\Riot Games"),
    ] {
        candidates.push(base.join("League of Legends").join("lockfile"));
    }
    candidates
}

/// Whether a League lockfile exists; a file stat only, no process scan.
pub fn lockfile_present() -> bool {
    lock(&LOCKFILE_PATH).iter().any(|path| path.is_file())
        || lockfile_candidates().iter().any(|path| path.is_file())
}

pub fn discover() -> Option<LcuEndpoint> {
    if let Some(path) = lock(&LOCKFILE_PATH).clone() {
        if let Some(endpoint) = read_at(&path) {
            return Some(endpoint);
        }
    }
    for path in lockfile_candidates() {
        if let Some(endpoint) = read_at(&path) {
            *lock(&LOCKFILE_PATH) = Some(path);
            return Some(endpoint);
        }
    }
    process_endpoint()
}

/// Whether the League Client process itself is alive. Used to tell a client
/// that is still starting (or a stale lockfile) apart from one that is gone.
///
/// Enumeration failures are surfaced so callers can pick the conservative
/// answer; this probe never gates account-switch safety.
pub fn league_process_running() -> Result<bool, crate::windows::process::SnapshotError> {
    crate::windows::process::any_running(&["LeagueClientUx.exe"])
}

pub async fn connect(
    endpoint: &LcuEndpoint,
) -> Result<WebSocketStream<MaybeTlsStream<TcpStream>>, String> {
    let scheme = if endpoint.protocol.eq_ignore_ascii_case("http") {
        "ws"
    } else {
        "wss"
    };
    let url = format!("{scheme}://127.0.0.1:{}/", endpoint.port);
    let mut request = url
        .into_client_request()
        .map_err(|e| format!("League client URL is invalid: {e}"))?;
    let value = HeaderValue::from_str(&authorization(endpoint))
        .map_err(|e| format!("League client credentials are invalid: {e}"))?;
    request.headers_mut().insert("Authorization", value);
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("League client TLS setup failed: {e}"))?;
    let connector = Connector::NativeTls(tls);

    // Connect the TCP socket first, verify the exact established peer process
    // and its Riot Authenticode signature, and only then run the authenticated
    // TLS/WebSocket handshake on that same socket (eliminating listener-swap
    // TOCTOU and basename-only spoofing).
    let stream = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, endpoint.port))
        .await
        .map_err(|e| format!("League client connection failed: {e}"))?;
    let client_port = stream
        .local_addr()
        .map_err(|e| format!("League client connection failed: {e}"))?
        .port();
    verify_league_peer(client_port, endpoint.port)?;
    client_async_tls_with_config(request, stream, None, Some(connector))
        .await
        .map(|(socket, _)| socket)
        .map_err(|e| format!("League client connection failed: {e}"))
}

/// Fails unless the peer owning the established loopback TCP connection on
/// `server_port` (connected from `client_port`) is a Riot-signed League client
/// executable, so another process can never receive the League password.
fn verify_league_peer(client_port: u16, server_port: u16) -> Result<(), String> {
    let peer_pid = peer_pid_for_connection(client_port, server_port)?
        .ok_or_else(|| "League client isn't the process on its port. Restart League.".to_string())?;
    let Some(exe_path) = crate::windows::process::executable_path_for_pid(peer_pid) else {
        return Err("League client isn't the process on its port. Restart League.".into());
    };
    if is_league_executable_path(&exe_path) && verify_riot_signature(&exe_path) {
        Ok(())
    } else {
        Err("League client isn't the process on its port. Restart League.".into())
    }
}

fn is_league_executable_path(path: &std::path::Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            name.eq_ignore_ascii_case("LeagueClientUx.exe")
                || name.eq_ignore_ascii_case("LeagueClient.exe")
        })
}

/// Verifies that `path` carries a Windows-trusted Authenticode signature whose
/// verified signer belongs to Riot Games, Inc. Runs offline using cached/local
/// trust data so revocation checks never stall loopback connections.
fn verify_riot_signature(path: &std::path::Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::Security::Cryptography::{
        CertCloseStore, CertFindCertificateInStore, CertFreeCertificateContext, CryptMsgClose,
        CryptMsgGetParam, CryptQueryObject, CERT_FIND_SUBJECT_CERT, CERT_INFO,
        CERT_NAME_ATTR_TYPE, CERT_NAME_SIMPLE_DISPLAY_TYPE,
        CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED, CERT_QUERY_FORMAT_FLAG_BINARY,
        CERT_QUERY_OBJECT_FILE, CMSG_SIGNER_INFO, CMSG_SIGNER_INFO_PARAM, PKCS_7_ASN_ENCODING,
        X509_ASN_ENCODING, szOID_ORGANIZATION_NAME,
    };
    use windows_sys::Win32::Security::WinTrust::{
        WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0,
        WINTRUST_FILE_INFO, WTD_CACHE_ONLY_URL_RETRIEVAL, WTD_CHOICE_FILE,
        WTD_REVOCATION_CHECK_NONE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE,
        WTD_STATEACTION_VERIFY, WTD_UI_NONE,
    };

    if !path.is_file() {
        return false;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut file_info = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: wide.as_ptr(),
        hFile: std::ptr::null_mut(),
        pgKnownSubject: std::ptr::null_mut(),
    };
    let mut data: WINTRUST_DATA = unsafe { std::mem::zeroed() };
    data.cbStruct = std::mem::size_of::<WINTRUST_DATA>() as u32;
    data.dwUIChoice = WTD_UI_NONE;
    data.fdwRevocationChecks = WTD_REVOKE_NONE;
    data.dwUnionChoice = WTD_CHOICE_FILE;
    data.Anonymous = WINTRUST_DATA_0 {
        pFile: &mut file_info,
    };
    data.dwStateAction = WTD_STATEACTION_VERIFY;
    data.dwProvFlags = WTD_REVOCATION_CHECK_NONE | WTD_CACHE_ONLY_URL_RETRIEVAL;
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;

    let status = unsafe {
        WinVerifyTrust(
            INVALID_HANDLE_VALUE,
            &mut action,
            std::ptr::addr_of_mut!(data).cast(),
        )
    };
    data.dwStateAction = WTD_STATEACTION_CLOSE;
    unsafe {
        WinVerifyTrust(
            INVALID_HANDLE_VALUE,
            &mut action,
            std::ptr::addr_of_mut!(data).cast(),
        );
    }
    if status != 0 {
        return false;
    }

    // `WinVerifyTrust` confirmed the PE's embedded Authenticode signature is
    // intact and chains to a Windows-trusted root; now inspect the signer cert.
    unsafe {
        let mut store = std::ptr::null_mut();
        let mut msg = std::ptr::null_mut();
        let queried = CryptQueryObject(
            CERT_QUERY_OBJECT_FILE,
            wide.as_ptr().cast(),
            CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED,
            CERT_QUERY_FORMAT_FLAG_BINARY,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut store,
            &mut msg,
            std::ptr::null_mut(),
        );
        if queried == 0 || store.is_null() || msg.is_null() {
            if !store.is_null() {
                CertCloseStore(store, 0);
            }
            if !msg.is_null() {
                CryptMsgClose(msg);
            }
            return false;
        }

        let mut size = 0u32;
        let mut trusted = false;
        if CryptMsgGetParam(msg, CMSG_SIGNER_INFO_PARAM, 0, std::ptr::null_mut(), &mut size) != 0
            && size as usize >= std::mem::size_of::<CMSG_SIGNER_INFO>()
        {
            let mut buf = vec![0u64; (size as usize).div_ceil(8)];
            if CryptMsgGetParam(msg, CMSG_SIGNER_INFO_PARAM, 0, buf.as_mut_ptr().cast(), &mut size) != 0 {
                let signer = &*(buf.as_ptr().cast::<CMSG_SIGNER_INFO>());
                let mut cert_info: CERT_INFO = std::mem::zeroed();
                cert_info.Issuer = signer.Issuer;
                cert_info.SerialNumber = signer.SerialNumber;
                let cert = CertFindCertificateInStore(
                    store,
                    X509_ASN_ENCODING | PKCS_7_ASN_ENCODING,
                    0,
                    CERT_FIND_SUBJECT_CERT,
                    std::ptr::addr_of!(cert_info).cast(),
                    std::ptr::null(),
                );
                if !cert.is_null() {
                    let cn = cert_name_string(cert, CERT_NAME_SIMPLE_DISPLAY_TYPE, std::ptr::null());
                    let org = cert_name_string(
                        cert,
                        CERT_NAME_ATTR_TYPE,
                        szOID_ORGANIZATION_NAME.cast(),
                    );
                    trusted = is_riot_signer(cn.as_deref(), org.as_deref());
                    CertFreeCertificateContext(cert);
                }
            }
        }
        CertCloseStore(store, 0);
        CryptMsgClose(msg);
        trusted
    }
}

unsafe fn cert_name_string(
    cert: *const windows_sys::Win32::Security::Cryptography::CERT_CONTEXT,
    kind: u32,
    param: *const std::ffi::c_void,
) -> Option<String> {
    use windows_sys::Win32::Security::Cryptography::CertGetNameStringW;
    let needed = CertGetNameStringW(cert, kind, 0, param, std::ptr::null_mut(), 0);
    if needed <= 1 {
        return None;
    }
    let mut buf = vec![0u16; needed as usize];
    let written = CertGetNameStringW(cert, kind, 0, param, buf.as_mut_ptr(), needed);
    if written <= 1 {
        return None;
    }
    Some(String::from_utf16_lossy(&buf[..(written as usize - 1)]))
}

fn is_riot_signer(cn: Option<&str>, org: Option<&str>) -> bool {
    const RIOT_SIGNER: &str = "Riot Games, Inc.";
    cn.is_some_and(|v| v.eq_ignore_ascii_case(RIOT_SIGNER))
        && org.is_some_and(|v| v.eq_ignore_ascii_case(RIOT_SIGNER))
}

/// PID owning the established IPv4 loopback server-side socket matching
/// `(127.0.0.1:server_port <-> 127.0.0.1:client_port)`.
fn peer_pid_for_connection(client_port: u16, server_port: u16) -> Result<Option<u32>, String> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID, MIB_TCP_STATE_ESTAB,
        TCP_TABLE_OWNER_PID_CONNECTIONS,
    };
    use windows_sys::Win32::Networking::WinSock::AF_INET;
    const NO_ERROR: u32 = 0;
    const ERROR_INSUFFICIENT_BUFFER: u32 = 122;
    let loopback = u32::from_ne_bytes([127, 0, 0, 1]);
    let mut size = 0u32;
    let mut buffer: Vec<u64> = Vec::new();
    // The table can grow between the size query and the read, so retry a few times.
    for _ in 0..4 {
        // SAFETY: `buffer` holds at least `size` bytes, 8-byte aligned.
        let result = unsafe {
            GetExtendedTcpTable(
                buffer.as_mut_ptr().cast(),
                &mut size,
                0,
                AF_INET as u32,
                TCP_TABLE_OWNER_PID_CONNECTIONS,
                0,
            )
        };
        match result {
            NO_ERROR if !buffer.is_empty() => {
                // SAFETY: the call succeeded, so the buffer starts with a
                // MIB_TCPTABLE_OWNER_PID followed by `dwNumEntries` rows.
                let rows = unsafe {
                    let table = buffer.as_ptr().cast::<MIB_TCPTABLE_OWNER_PID>();
                    std::slice::from_raw_parts(
                        std::ptr::addr_of!((*table).table).cast::<MIB_TCPROW_OWNER_PID>(),
                        (*table).dwNumEntries as usize,
                    )
                };
                return Ok(rows
                    .iter()
                    .find(|row| {
                        row.dwState == MIB_TCP_STATE_ESTAB as u32
                            && row.dwLocalAddr == loopback
                            && u16::from_be(row.dwLocalPort as u16) == server_port
                            && row.dwRemoteAddr == loopback
                            && u16::from_be(row.dwRemotePort as u16) == client_port
                    })
                    .map(|row| row.dwOwningPid));
            }
            NO_ERROR | ERROR_INSUFFICIENT_BUFFER => {
                buffer = vec![0u64; (size as usize).div_ceil(8).max(1)];
            }
            error => return Err(format!("Couldn't read the League client's port (error {error}).")),
        }
    }
    Err("Couldn't read the League client's port. Try again.".into())
}

pub fn scheme(endpoint: &LcuEndpoint) -> &'static str {
    if endpoint.protocol.eq_ignore_ascii_case("http") {
        "http"
    } else {
        "https"
    }
}

pub fn authorization(endpoint: &LcuEndpoint) -> String {
    let raw =
        base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", endpoint.password));
    format!("Basic {raw}")
}

pub fn api_url(endpoint: &LcuEndpoint, path: &str) -> String {
    format!("{}://127.0.0.1:{}{path}", scheme(endpoint), endpoint.port)
}

fn read_at(path: &std::path::Path) -> Option<LcuEndpoint> {
    if !path.is_file() {
        return None;
    }
    // Riot keeps the lockfile open. Share read/write/delete so we can inspect it.
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(0x7)
        .open(path)
        .ok()?;
    let mut body = String::new();
    file.read_to_string(&mut body).ok()?;
    let (pid, endpoint) = parse_lockfile(&body)?;
    // The lockfile outlives a client shutdown, so a lone file read would report a
    // closed client as running. Require the recorded pid to still be League.
    league_pid_alive(pid).then_some(endpoint)
}

fn league_pid_alive(pid: u32) -> bool {
    // A single Toolhelp32 pass is far cheaper than a full sysinfo refresh, and
    // `discover` runs from the champion-select watcher every few seconds.
    match crate::windows::process::image_for_pid(pid) {
        Ok(Some(image)) => {
            image.eq_ignore_ascii_case("LeagueClient.exe")
                || image.eq_ignore_ascii_case("LeagueClientUx.exe")
        }
        // The pid is gone, so the lockfile is stale.
        Ok(None) => false,
        // An unreadable table is treated as "still there": discover returns the
        // endpoint and the caller's request decides whether it is real.
        Err(_) => true,
    }
}

fn process_endpoint() -> Option<LcuEndpoint> {
    {
        let mut last = lock(&LAST_PROCESS_SCAN);
        if let Some(at) = *last {
            if at.elapsed() < PROCESS_SCAN_INTERVAL {
                return cached_endpoint(&mut lock(&SCANNED_ENDPOINT), league_pid_alive);
            }
        }
        *last = Some(Instant::now());
    }
    let found = scan_system();
    *lock(&SCANNED_ENDPOINT) = found.clone();
    found.map(|(_, endpoint)| endpoint)
}

/// The last scan's endpoint while its process is still alive; drops it otherwise.
fn cached_endpoint(
    cache: &mut Option<(u32, LcuEndpoint)>,
    alive: impl Fn(u32) -> bool,
) -> Option<LcuEndpoint> {
    if !cache.as_ref().is_some_and(|(pid, _)| alive(*pid)) {
        *cache = None;
    }
    cache.as_ref().map(|(_, endpoint)| endpoint.clone())
}

/// Plain `refresh_processes` leaves `cmd` at `UpdateKind::Never`, so every
/// process reports an empty command line. Command lines must be requested
/// explicitly or `--app-port` / `--remoting-auth-token` are never found.
fn cmd_scan_system() -> sysinfo::System {
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing().with_cmd(sysinfo::UpdateKind::Always),
    );
    system
}

fn scan_system() -> Option<(u32, LcuEndpoint)> {
    let system = cmd_scan_system();
    first_endpoint(system.processes().iter().filter_map(|(pid, process)| {
        if !process.name().to_string_lossy().eq_ignore_ascii_case("LeagueClientUx.exe") {
            return None;
        }
        let command = process
            .cmd()
            .iter()
            .map(|part| part.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ");
        Some((pid.as_u32(), command))
    }))
}

/// The first usable endpoint; a client with a malformed command line is skipped.
fn first_endpoint(clients: impl Iterator<Item = (u32, String)>) -> Option<(u32, LcuEndpoint)> {
    for (pid, command) in clients {
        let Some(port) = arg_value(&command, "--app-port=").and_then(|p| p.parse::<u16>().ok())
        else {
            continue;
        };
        let Some(password) = arg_value(&command, "--remoting-auth-token=") else {
            continue;
        };
        if port == 0 || password.is_empty() {
            continue;
        }
        return Some((
            pid,
            LcuEndpoint {
                port,
                password,
                protocol: "https".to_string(),
            },
        ));
    }
    None
}

fn arg_value(command: &str, key: &str) -> Option<String> {
    command.split_whitespace().find_map(|token| {
        token
            .trim_matches('"')
            .strip_prefix(key)
            .map(|value| value.trim_matches('"').to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lockfile_line() {
        let (pid, endpoint) = parse_lockfile("LeagueClient:1234:51234:abcTOKEN:https\n").unwrap();
        assert_eq!(pid, 1234);
        assert_eq!(endpoint.port, 51234);
        assert_eq!(endpoint.password, "abcTOKEN");
        assert_eq!(endpoint.protocol, "https");
    }

    #[test]
    fn parses_lockfile_line_from_ux_process() {
        let (pid, endpoint) = parse_lockfile("LeagueClientUx:1234:51234:abcTOKEN:https\n").unwrap();
        assert_eq!(pid, 1234);
        assert_eq!(endpoint.port, 51234);
    }

    #[test]
    fn rejects_garbage_lockfile_content() {
        assert!(parse_lockfile("").is_none());
        assert!(parse_lockfile("not a lockfile").is_none());
        assert!(parse_lockfile("name:pid:port:password:protocol\n").is_none());
        assert!(parse_lockfile("LeagueClient:123:0:tok:https\n").is_none());
        assert!(parse_lockfile("LeagueClient:0:51234:tok:https\n").is_none());
        assert!(parse_lockfile("OtherProcess:123:51234:tok:https\n").is_none());
    }

    fn endpoint(port: u16) -> LcuEndpoint {
        LcuEndpoint { port, password: "p".into(), protocol: "https".into() }
    }

    #[test]
    fn throttled_scan_reuses_endpoint_while_process_lives() {
        let mut cache = Some((7, endpoint(5000)));
        assert_eq!(cached_endpoint(&mut cache, |pid| pid == 7), Some(endpoint(5000)));
        assert_eq!(cached_endpoint(&mut cache, |pid| pid == 7), Some(endpoint(5000)));
        assert_eq!(cached_endpoint(&mut cache, |_| false), None);
        assert!(cache.is_none());
        assert_eq!(cached_endpoint(&mut None, |_| true), None);
    }

    #[test]
    fn scan_skips_malformed_clients_instead_of_giving_up() {
        let clients = vec![
            (1, "LeagueClientUx.exe --app-port=abc --remoting-auth-token=x".to_string()),
            (2, "LeagueClientUx.exe --remoting-auth-token=x".to_string()),
            (3, "LeagueClientUx.exe --app-port=0 --remoting-auth-token=x".to_string()),
            (4, "LeagueClientUx.exe --app-port=6000 --remoting-auth-token=tok".to_string()),
        ];
        let (pid, found) = first_endpoint(clients.into_iter()).unwrap();
        assert_eq!((pid, found.port, found.password.as_str()), (4, 6000, "tok"));
    }

    #[test]
    fn extracts_lcu_arguments_from_command_line() {
        let command = r#""C:\Riot Games\League of Legends\LeagueClientUx.exe" --app-port=51234 --remoting-auth-token=secret"#;
        assert_eq!(arg_value(command, "--app-port=").as_deref(), Some("51234"));
        assert_eq!(
            arg_value(command, "--remoting-auth-token=").as_deref(),
            Some("secret")
        );
        assert_eq!(arg_value(command, "--missing="), None);
    }

    #[test]
    fn refresh_kind_used_by_scan_populates_command_lines() {
        let system = cmd_scan_system();
        assert!(
            system
                .processes()
                .values()
                .any(|process| !process.cmd().is_empty()),
            "no process reported a command line"
        );
    }

    #[test]
    fn finds_the_peer_process_for_an_established_loopback_connection() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let server_port = listener.local_addr().unwrap().port();
        let client = std::net::TcpStream::connect(("127.0.0.1", server_port)).unwrap();
        let client_port = client.local_addr().unwrap().port();
        let _server = listener.accept().unwrap();
        assert_eq!(
            peer_pid_for_connection(client_port, server_port).unwrap(),
            Some(std::process::id())
        );
        // Our own test binary is neither named League nor signed by Riot.
        assert!(verify_league_peer(client_port, server_port).is_err());
    }

    #[test]
    fn league_peer_requires_expected_image_and_riot_signature() {
        use std::path::Path;
        assert!(is_league_executable_path(Path::new(r"C:\Riot Games\League of Legends\LeagueClientUx.exe")));
        assert!(is_league_executable_path(Path::new(r"D:\Games\LeagueClient.exe")));
        assert!(!is_league_executable_path(Path::new(r"C:\Temp\evil.exe")));
        assert!(is_riot_signer(Some("Riot Games, Inc."), Some("Riot Games, Inc.")));
        assert!(!is_riot_signer(Some("Microsoft Windows"), Some("Microsoft Corporation")));
        assert!(!is_riot_signer(Some("Riot Games, Inc."), None));
        // Unsigned current test executable and Microsoft-signed cmd.exe must both be rejected.
        assert!(!verify_riot_signature(&std::env::current_exe().unwrap()));
        assert!(!verify_riot_signature(Path::new(r"C:\Windows\System32\cmd.exe")));
        assert!(!verify_riot_signature(Path::new(r"C:\nonexistent-swapper-test.exe")));
        // When League is installed locally, verify against the real Riot-signed binary.
        let league_ux = Path::new(r"C:\Riot Games\League of Legends\LeagueClientUx.exe");
        if league_ux.is_file() {
            assert!(verify_riot_signature(league_ux));
        }
    }

    #[test]
    fn builds_basic_authorization_and_api_url() {
        let endpoint = LcuEndpoint {
            port: 51234,
            password: "abcTOKEN".into(),
            protocol: "https".into(),
        };
        assert_eq!(authorization(&endpoint), "Basic cmlvdDphYmNUT0tFTg==");
        assert_eq!(
            api_url(&endpoint, "/lol-summoner/v1/current-summoner"),
            "https://127.0.0.1:51234/lol-summoner/v1/current-summoner"
        );
    }
}
