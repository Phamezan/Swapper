import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle } from "@/components/icons/lucide";
import { CheckIcon, RefreshIcon } from "../full-app/ui/icons";
import { Button } from "@/components/ui/button";
import { RiotClientIcon } from "../riotIcon";
import { IdentityCard } from "./IdentityCard";
import riotSignIn from "../assets/add-account/riot-signin.png";
import staySignedIn from "../assets/add-account/stay-signed-in.png";
import type { AppState } from "./types";
import type { AppController } from "./useAppController";

const STEPS = ["Open Riot Client", "Sign in", "Save account"] as const;

/** Add account: a 3-step progress bar, the current step on the left, a screenshot guide on the right. */
export function AddAccountFlow({ controller }: { controller: AppController }) {
  const { addStage, detect } = controller;
  const step = addStage === "signIn" ? 1 : detect.phase === "found" ? 3 : 2;
  return (
    <div className="form-content add-flow">
      <ol className="add-steps" aria-label={`Step ${step} of ${STEPS.length}`}>
        {STEPS.map((label, index) => {
          const n = index + 1;
          const state = n < step ? "is-complete" : n === step ? "is-active" : "is-upcoming";
          return (
            <li key={label} className={`add-step ${state}`} aria-current={n === step ? "step" : undefined}>
              <span className="add-step-mark">{n < step ? <CheckIcon size={13} /> : n}</span>
              <span className="add-step-label">{label}</span>
            </li>
          );
        })}
      </ol>
      <div className="add-flow-body">
        <section className="add-stage">
          {step === 1 ? <OpenStep controller={controller} /> : step === 2 ? <SignInStep controller={controller} /> : <SaveStep controller={controller} />}
        </section>
        <SignInGuide done={step === 3} />
      </div>
    </div>
  );
}

function OpenStep({ controller }: { controller: AppController }) {
  const { data, busy, action, setAddStage } = controller;
  const adding = data.accounts.length > 0;
  return <>
    <h2>{adding ? "Add another account" : "Save a Riot account"}</h2>
    <p>Swapper never sees your password. Sign in once through Riot Client and Swapper saves your session.</p>
    <ol className="add-checklist">
      <li><span>Open Riot Client{adding && <small>Riot Client opens on the sign-in screen so you can log into the new account.</small>}</span></li>
      <li><span>Log in and check <strong>Stay signed in</strong></span></li>
      <li><span>Return here and click <strong>Save account</strong></span></li>
    </ol>
    <Button className="primary-action riot-launch" disabled={busy !== null} onClick={() => action("launch", async () => {
      return adding ? invoke<AppState>("begin_add") : invoke<void>("open_riot");
    }, () => setAddStage("identify"))}>
      {busy === "launch" ? <LoaderCircle className="spin" size={16} /> : <RiotClientIcon />}
      {adding ? "Sign in to another account" : "Open Riot Client"}
    </Button>
    <button className="text-action" onClick={() => setAddStage("identify")}>Already signed in? Detect account</button>
  </>;
}

function SignInStep({ controller }: { controller: AppController }) {
  const { detect, busy, action, setAddStage, setError, setDetectRound } = controller;
  const back = <button className="text-action" onClick={() => setAddStage("signIn")}>Back to step 1</button>;
  if (detect.phase === "failed") return <>
    <h2>Couldn't find your account</h2>
    <p>{detect.problem ?? "Swapper couldn't find a saved login yet. Check “Stay signed in” in Riot Client and try again."}</p>
    <Button className="primary-action" disabled={busy !== null} onClick={() => { setError(null); setDetectRound((round) => round + 1); }}>
      <RefreshIcon size={16} /> Try again
    </Button>
    {back}
  </>;
  const noClient = detect.phase === "waiting" && detect.reason === "noClient";
  return <>
    <h2>{noClient ? "Open Riot Client" : "Sign in inside Riot Client"}</h2>
    <div className="add-status" role="status">
      <LoaderCircle className="spin" size={15} /> {noClient ? "Looking for Riot Client…" : "Watching for your sign-in…"}
    </div>
    <ol className="add-checklist">
      <li><span>Type your Riot username and password</span></li>
      <li><span>Check <strong>Stay signed in</strong></span></li>
      <li><span>Click the login arrow. Swapper finds the account on its own.</span></li>
    </ol>
    <div className="add-hint">Signed in already and nothing happened? Sign out in Riot Client, then sign back in with <strong>Stay signed in</strong> checked.</div>
    <Button variant="outline" className="add-secondary" disabled={busy !== null} onClick={() => action("launch", () => invoke<void>("open_riot"))}>
      {busy === "launch" ? <LoaderCircle className="spin" size={16} /> : <RiotClientIcon />} Open Riot Client again
    </Button>
    {back}
  </>;
}

function SaveStep({ controller }: { controller: AppController }) {
  const { detect, busy, navigate, setAddStage, conflictingSavedAccount, saveDetected } = controller;
  if (detect.phase !== "found") return null;
  const other = <button className="text-action" onClick={() => setAddStage("signIn")}>Use a different account</button>;
  if (conflictingSavedAccount) return <>
    <h2>Account name already saved</h2>
    <p>This Riot ID is already saved differently. Swapper can't copy or update it.</p>
    <IdentityCard identity={detect.identity} />
    <Button variant="outline" className="add-secondary" onClick={() => navigate("accounts")}>Back to accounts</Button>
    {other}
  </>;
  if (detect.savedAccountId === null) return <>
    <h2>Account found</h2>
    <p>Save it and it shows up in your account list, ready to switch to.</p>
    <IdentityCard identity={detect.identity} />
    <Button className="primary-action" disabled={busy !== null} onClick={() => saveDetected(detect.identity, "save", () => navigate("accounts"))}>
      {busy === "save" ? <LoaderCircle className="spin" size={16} /> : <CheckIcon size={16} />} Save account
    </Button>
    {other}
  </>;
  return <>
    <h2>Account already saved</h2>
    <p>This Riot account is already saved in Swapper. Update it to keep the latest sign-in.</p>
    <IdentityCard identity={detect.identity} />
    <Button className="primary-action" disabled={busy !== null} onClick={() => saveDetected(detect.identity, "update", () => navigate("accounts"))}>
      {busy === "update" ? <LoaderCircle className="spin" size={16} /> : <RefreshIcon size={16} />} Update saved account
    </Button>
    {other}
  </>;
}

function SignInGuide({ done }: { done: boolean }) {
  return (
    <aside className={`add-guide${done ? " is-done" : ""}`} aria-labelledby="add-guide-title">
      <div className="add-guide-head">
        <h3 id="add-guide-title">How to sign in</h3>
        {done && <span className="add-guide-ok"><CheckIcon size={14} /> Signed in</span>}
      </div>
      <figure className="add-guide-shot">
        <span className="add-guide-bar">Riot Client</span>
        <span className="add-guide-image">
          <img src={riotSignIn} width={404} height={465} loading="lazy"
            alt="Riot Client sign-in screen: username and password fields, then the Stay signed in checkbox at the bottom" />
          {!done && <span className="add-guide-ring" aria-hidden="true" />}
        </span>
      </figure>
      <div className="add-guide-callout">
        <img src={staySignedIn} width={140} height={47} loading="lazy" alt="The Stay signed in checkbox, checked red" />
        <div>
          <strong>Check this box</strong>
          <p>Make sure this box is checked red before you sign in. Without it, Swapper can't detect your account.</p>
        </div>
      </div>
    </aside>
  );
}
