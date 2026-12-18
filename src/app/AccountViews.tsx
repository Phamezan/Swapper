import { useEffect, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { Tooltip } from "../full-app/ui/Tooltip";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, LoaderCircle, Pencil, Trash2, X } from "@/components/icons/lucide";
import { AddAccountIcon, AddIcon, BackIcon, CheckIcon, ReorderIcon, SettingsIcon, WarningIcon } from "../full-app/ui/icons";
import { GameEmblem } from "@/components/GameEmblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RepairPanel } from "../accounts/RepairPanel";
import { CreateShortcutButton } from "../accounts/CreateShortcutButton";
import { UpdateBanner } from "../settings/UpdateSection";
import { LiveGameCompact } from "../full-app/LiveGameCompact";
import { useInGame } from "../full-app/LiveGameData";
import { PageHeader } from "../full-app/ui/PageHeader";
import { IdentityCard } from "./IdentityCard";
import { AddAccountFlow } from "./AddAccountFlow";
import { LaunchTargetPicker } from "../settings/LaunchTargetPicker";
import { LAUNCH_TARGET_NAMES, openLabel, resolveLaunchTarget } from "./launchTarget";
import { targetActionLabel } from "../full-app/clientDockModel";
import type { AppState, FullAppBridge, LaunchTarget } from "./types";
import type { AppController } from "./useAppController";

const QUICK_LAUNCH_TARGETS: readonly LaunchTarget[] = ["league", "tft", "valorant", "riot_client"];

function AccountName({ name }: { name: string }) {
  const hash = name.indexOf("#");
  if (hash <= 0) return <strong>{name}</strong>;
  return (
    <strong>
      {name.slice(0, hash)}
      <span className="account-tag">{name.slice(hash)}</span>
    </strong>
  );
}

export function AccountsView({ controller, fullApp }: { controller: AppController; fullApp?: FullAppBridge }) {
  const {
    data, clientHealth, runningClients, busy, switchingAccountId, setName, setEditing, setPendingRemove, repairableId,
    setDetectedPrompt, showError, showRemoteQr, dismissReconnect, navigate, isBusy, openAccountMenu,
    switchToAccount, startRepair, visibleDetectedPrompt, displayedActiveId, saveDetected, reorderAccounts, setLaunchTarget,
  } = controller;
  const AccountsSurface = fullApp?.Accounts;
  const liveInGame = useInGame();
  const inGame = !fullApp && liveInGame;
  const [showAccountsInGame, setShowAccountsInGame] = useState(false);
  const [reordering, setReordering] = useState(false);
  useEffect(() => {
    setShowAccountsInGame(false);
  }, [inGame]);

  const activeRiotId = data.accounts.find(account => account.id === displayedActiveId)?.riotId?.toLowerCase();
  const activeRank = activeRiotId && activeRiotId === fullApp?.signedIn?.toLowerCase() ? fullApp.activeRank : null;
  const showingInGame = inGame && !showAccountsInGame;

  if (!fullApp) {
    return (
      <AnimatePresence mode="wait" initial={false}>
        {showingInGame ? (
          <motion.div
            key="tray-in-game"
            className="tray-stage"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="panel-heading compact in-game-heading">
              <Tooltip label="Back to accounts">
                <button
                  type="button"
                  className="icon-button back-button"
                  aria-label="Back to accounts"
                  onClick={() => setShowAccountsInGame(true)}
                >
                  <BackIcon size={17} />
                </button>
              </Tooltip>
              <div className="in-game-heading-copy">
                <i className="in-game-heading-dot" aria-hidden />
                <h1>In game</h1>
              </div>
              <Tooltip label="Settings">
                <button
                  type="button"
                  className="icon-button in-game-settings-btn"
                  aria-label="Settings"
                  disabled={isBusy}
                  onClick={() => navigate("settings")}
                >
                  <SettingsIcon size={19} />
                </button>
              </Tooltip>
            </div>
            <LiveGameCompact />
          </motion.div>
        ) : (
          <motion.div
            key="tray-accounts"
            className="tray-stage"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="panel-heading">
              <div>{data.accounts.length === 0 && <p className="eyebrow">Get started</p>}<h1>Accounts</h1></div>
              <div className="panel-heading-actions">
                {inGame && (
                  <Tooltip label="Return to live game">
                    <motion.button
                      type="button"
                      className="live-return-pill"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.96 }}
                      transition={{ type: "spring", stiffness: 460, damping: 28 }}
                      onClick={() => setShowAccountsInGame(false)}
                    >
                      <i aria-hidden />
                      In game
                    </motion.button>
                  </Tooltip>
                )}
                {data.accounts.length > 0 && (
                  <Button variant="outline" size="sm" className="accounts-edit-btn" disabled={isBusy} onClick={() => navigate("edit")}>
                    <Pencil size={14} aria-hidden /> Edit
                  </Button>
                )}
                <Tooltip label="Settings"><button className="icon-button" aria-label="Settings" disabled={isBusy} onClick={() => navigate("settings")}><SettingsIcon size={19} /></button></Tooltip>
              </div>
            </div>
            {data.remote.lanReconnectNeeded && (
              <div className="reconnect-banner" role="status">
                <WarningIcon size={16} />
                <span>PC address changed. Reconnect your phone.</span>
                <button type="button" className="reconnect-banner-action" onClick={showRemoteQr}>Show QR</button>
                <button type="button" className="reconnect-dismiss" aria-label="Dismiss reconnect notice" onClick={dismissReconnect}><X size={14} /></button>
              </div>
            )}
            <UpdateBanner onOpenSettings={() => navigate("settings")} />
            {visibleDetectedPrompt && (
              <section className="detected-prompt">
                <strong className="detected-title">Signed-in account detected</strong>
                <IdentityCard identity={visibleDetectedPrompt} />
                <Button className="primary-action" disabled={isBusy} onClick={() => saveDetected(visibleDetectedPrompt, "save-detected", () => setDetectedPrompt(null))}>
                  {busy === "save-detected" ? <LoaderCircle className="spin" size={16} /> : <CheckIcon size={16} />} Save Account
                </Button>
              </section>
            )}
            <LayoutGroup>
              <div className="account-list">
                {data.accounts.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-symbol"><AddIcon size={22} /></div>
                    <h2>No accounts yet</h2>
                    <p>Sign in through Riot Client, then save it here.</p>
                    <Button disabled={isBusy} onClick={() => navigate("add")}>Add first account <ArrowRight size={15} /></Button>
                  </div>
                ) : data.accounts.map((account, index) => {
                  const isActive = displayedActiveId === account.id;
                  const isThisSwitching = switchingAccountId === account.id || busy === `switch-${account.id}`;
                  const defaultTarget = resolveLaunchTarget(account.launchTarget, data.launchTarget);
                  const needsRepair = !isActive && repairableId === account.id;
                  const metaParts: string[] = [];
                  if (isThisSwitching) {
                    metaParts.push("Switching…");
                  } else if (needsRepair) {
                    metaParts.push("Needs repair");
                  } else if (account.nickname && account.riotId) {
                    metaParts.push(account.riotId);
                  }
                  if (account.region && !isThisSwitching) metaParts.push(account.region);

                  return (
                    <motion.div
                      key={account.id}
                      layout="position"
                      transition={{ type: "spring", stiffness: 440, damping: 34 }}
                      className={`account-card${isActive ? " is-active" : ""}${isThisSwitching ? " is-switching" : ""}${needsRepair ? " is-repair" : ""}`}
                      onContextMenu={(event) => { event.preventDefault(); openAccountMenu(account.id, event.clientX, event.clientY); }}
                    >
                      <button
                        type="button"
                        className={`account-row${isActive ? " is-active" : ""}`}
                        disabled={isBusy}
                        onClick={() => void switchToAccount(account.id)}
                        onKeyDown={(event) => {
                          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                            event.preventDefault();
                            const rect = event.currentTarget.getBoundingClientRect();
                            openAccountMenu(account.id, rect.left + 12, rect.bottom - 8);
                          }
                        }}
                      >
                        {account.iconDataUrl
                          ? <img className="account-avatar account-avatar-image" src={account.iconDataUrl} alt="" />
                          : <span className="account-avatar">{account.name.slice(0, 1).toUpperCase() || index + 1}</span>}
                        <span className="account-copy">
                          <AccountName name={account.name} />
                          {metaParts.length > 0 && (
                            <small className={needsRepair ? "is-warn" : isThisSwitching ? "is-switching" : undefined}>
                              {metaParts.join(" · ")}
                            </small>
                          )}
                        </span>
                        <AnimatePresence mode="popLayout" initial={false}>
                          {isThisSwitching ? (
                            <motion.span
                              key="switching"
                              className="account-status-slot"
                              initial={{ opacity: 0, scale: 0.7 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.7 }}
                              transition={{ duration: 0.16 }}
                            >
                              <LoaderCircle className="spin" size={18} />
                            </motion.span>
                          ) : isActive ? (
                            <motion.span
                              key="active"
                              className="active-indicator"
                              aria-label="Active account"
                              initial={{ opacity: 0, scale: 0.65 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.65 }}
                              transition={{ type: "spring", stiffness: 460, damping: 24 }}
                            >
                              <CheckIcon size={13} strokeWidth={2.8} />
                            </motion.span>
                          ) : (
                            <motion.span
                              key="badge"
                              className="account-status-slot"
                              initial={{ opacity: 0, scale: 0.8 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.8 }}
                              transition={{ duration: 0.15 }}
                            >
                              <Tooltip label={`Switch & ${openLabel(account.launchTarget, data.launchTarget).toLowerCase()}`}>
                                <span className="account-target-badge" aria-hidden>
                                  <GameEmblem target={defaultTarget} />
                                </span>
                              </Tooltip>
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </button>
                      <AnimatePresence initial={false}>
                        {isActive && (
                          <motion.div
                            key="launch-bar"
                            className="account-launch-collapse"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                          >
                            <div className="account-launch-bar" role="group" aria-label={`Launch or restart a game on ${account.name}`}>
                              {QUICK_LAUNCH_TARGETS.map((target) => {
                                const isDefault = target === defaultTarget;
                                const action = targetActionLabel(target, clientHealth, runningClients);
                                const gameName = LAUNCH_TARGET_NAMES[target];
                                const actionLabel = `${action} ${gameName}`;
                                return (
                                  <Tooltip key={target} label={isDefault ? `${actionLabel} (default)` : actionLabel}>
                                    <motion.button
                                      type="button"
                                      className={`account-launch-btn${isDefault ? " is-default" : ""}`}
                                      disabled={isBusy}
                                      aria-label={actionLabel}
                                      whileHover={isBusy ? undefined : { y: -1, scale: 1.03 }}
                                      whileTap={isBusy ? undefined : { scale: 0.96, y: 0 }}
                                      transition={{ type: "spring", stiffness: 500, damping: 28 }}
                                      onClick={() => void switchToAccount(account.id, false, target)}
                                    >
                                      <GameEmblem target={target} />
                                      <span className="account-launch-label" aria-hidden>
                                        <b>{action}</b>
                                        <small>{gameName}</small>
                                      </span>
                                    </motion.button>
                                  </Tooltip>
                                );
                              })}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <AnimatePresence initial={false}>
                        {isThisSwitching && (
                          <motion.span
                            key="switch-bar"
                            className="account-switch-bar"
                            aria-hidden
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.16 }}
                          />
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}
              </div>
            </LayoutGroup>
            {data.accounts.length > 0 && <Button variant="outline" className="add-inline" disabled={isBusy} onClick={() => navigate("add")}><AddAccountIcon size={17} /> Add account</Button>}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  const canReorder = Boolean(AccountsSurface) && data.accounts.length > 1;

  return (
          <>
            <PageHeader title="Accounts" actions={canReorder && (reordering
              ? <button type="button" className="fa-primary fa-reorder-toggle" onClick={() => setReordering(false)}><CheckIcon size={16} aria-hidden /> Done</button>
              : <button type="button" className="fa-secondary fa-reorder-toggle" disabled={isBusy} onClick={() => setReordering(true)}><ReorderIcon size={16} /> Reorder</button>)} />
            {data.remote.lanReconnectNeeded && (
              <div className="reconnect-banner" role="status">
                <WarningIcon size={16} />
                <span>PC address changed. Reconnect your phone.</span>
                <button type="button" className="reconnect-banner-action" onClick={showRemoteQr}>Show QR</button>
                <button type="button" className="reconnect-dismiss" aria-label="Dismiss reconnect notice" onClick={dismissReconnect}><X size={14} /></button>
              </div>
            )}
            <UpdateBanner onOpenSettings={() => navigate("settings")} />
            {visibleDetectedPrompt && (
              <section className="detected-prompt">
                <strong className="detected-title">Signed-in account detected</strong>
                <IdentityCard identity={visibleDetectedPrompt} />
                <Button className="primary-action" disabled={isBusy} onClick={() => saveDetected(visibleDetectedPrompt, "save-detected", () => setDetectedPrompt(null))}>
                  {busy === "save-detected" ? <LoaderCircle className="spin" size={16} /> : <CheckIcon size={16} />} Save Account
                </Button>
              </section>
            )}
            {AccountsSurface && <AccountsSurface accounts={data.accounts} activeId={displayedActiveId} switchingId={switchingAccountId} repairableId={repairableId} busy={isBusy} closed={fullApp?.clientClosed ?? clientHealth === "closed"}
              cards={fullApp?.cards} activeRank={activeRank}
              defaultLaunchTarget={data.launchTarget} onLaunchTarget={(id, target) => void setLaunchTarget(id, target)}
              onSwitch={id => void switchToAccount(id)} onRestart={fullApp?.onRestart} onAdd={() => navigate("add")} onRepair={startRepair} onError={showError} onReorder={ids => void reorderAccounts(ids)} startReorder={fullApp?.reorderAccounts} onReorderStarted={fullApp?.onReorderStarted} visible={fullApp?.active ?? true}
              editing={reordering} onEditingChange={setReordering}
              onRename={account => { navigate("edit"); setEditing(account.id); setName(account.nickname ?? ""); }}
              onRemove={id => { navigate("remove"); setPendingRemove(id); }} />}
          </>
  );
}

export function AccountForms({ controller }: { controller: AppController; fullApp?: FullAppBridge }) {
  const {
    data, view, busy, name, setName, editing, setEditing, pendingRemove, setPendingRemove,
    repairingId, setRepairingId, sync, showError, action, navigate, setLaunchTarget,
  } = controller;
  return (
          <>
            {view === "repair" && <RepairPanel
              account={data.accounts.find((account) => account.id === repairingId)}
              onDone={(next) => { setRepairingId(null); sync(next); navigate("accounts"); }}
              onCancel={() => { setRepairingId(null); navigate("accounts"); }}
            />}

            {view === "add" && <AddAccountFlow controller={controller} />}

            {(view === "edit" || view === "remove") && <div className="manage-list">
              {data.accounts.length === 0 && <p className="support-text">No saved accounts.</p>}
              {data.accounts.map((account) => <div className="manage-row" key={account.id}>
                {account.iconDataUrl
                  ? <img className="manage-avatar account-avatar-image" src={account.iconDataUrl} alt="" />
                  : <div className="manage-avatar">{account.name.slice(0, 1).toUpperCase()}</div>}
                <div className="manage-copy">
                  {editing === account.id
                    ? <Input
                        autoFocus
                        value={name}
                        maxLength={40}
                        placeholder={account.riotId ?? account.name}
                        onChange={(e) => setName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") action("nickname", () => invoke<AppState>("set_nickname", { id: account.id, name }), () => setEditing(null));
                          else if (e.key === "Escape") setEditing(null);
                        }}
                      />
                    : <strong>{account.name}</strong>}
                  {editing !== account.id && account.nickname && account.riotId && <small>{account.riotId}</small>}
                </div>
                {view === "edit" && editing !== account.id && (
                  <CreateShortcutButton accountId={account.id} accountName={account.name} disabled={busy !== null} onError={showError} />
                )}
                {view === "edit" ? editing === account.id ? (
                  <>
                    <Tooltip label={`Save nickname for ${account.name}`}><button className="icon-button" aria-label={`Save nickname for ${account.name}`} onClick={() => action("nickname", () => invoke<AppState>("set_nickname", { id: account.id, name }), () => setEditing(null))}><CheckIcon size={17} /></button></Tooltip>
                    <Tooltip label="Cancel rename"><button className="icon-button" aria-label="Cancel rename" onClick={() => setEditing(null)}><X size={15} /></button></Tooltip>
                  </>
                ) : (
                  <>
                    <Tooltip label={`Rename ${account.name}`}><button className="icon-button" aria-label={`Rename ${account.name}`} onClick={() => { setPendingRemove(null); setEditing(account.id); setName(account.nickname ?? ""); }}><Pencil size={16} /></button></Tooltip>
                    <Tooltip label={`Remove ${account.name}`}><button className="icon-button danger-icon" aria-label={`Remove ${account.name}`} onClick={() => { setEditing(null); setPendingRemove(pendingRemove === account.id ? null : account.id); }}><Trash2 size={15} /></button></Tooltip>
                  </>
                ) : <button className="icon-button danger-icon" aria-label={`Remove ${account.name}`} onClick={() => setPendingRemove(account.id)}><Trash2 size={16} /></button>}
                {view === "edit" && <div className="manage-launch">
                  <span>On swap</span>
                  <LaunchTargetPicker label={`What opens after switching to ${account.name}`} perAccount global={data.launchTarget} value={account.launchTarget ?? null} disabled={busy !== null}
                    onChange={(target) => void setLaunchTarget(account.id, target)} />
                </div>}
                {pendingRemove === account.id && <div className="remove-confirm"><span>Remove this saved session?</span><Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => action("remove", () => invoke<AppState>("remove_account", { id: account.id }), () => setPendingRemove(null))}>Remove</Button><Button size="sm" variant="ghost" onClick={() => setPendingRemove(null)}>Cancel</Button></div>}
              </div>)}
            </div>}

          </>
  );
}

export function AccountMenu({ controller }: { controller: AppController; fullApp?: FullAppBridge }) {
  const {
    view, setName, setEditing, setPendingRemove, accountMenu, setAccountMenu, navigate, menuAccount,
    switchToAccount,
  } = controller;
  return (
    <AnimatePresence>
      {accountMenu && menuAccount && view === "accounts" && (
        <motion.div
          key={menuAccount.id}
          className="account-context-menu"
          role="menu"
          aria-label={`Actions for ${menuAccount.name}`}
          style={{ left: accountMenu.x, top: accountMenu.y }}
          initial={{ opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: -4 }}
          transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
        >
          <button role="menuitem" autoFocus onClick={() => { setAccountMenu(null); void switchToAccount(menuAccount.id); }}>Switch to account</button>
          <div className="account-menu-launch" role="group" aria-label={`Switch to ${menuAccount.name} and launch`}>
            {QUICK_LAUNCH_TARGETS.map((target) => (
              <Tooltip key={target} label={`Open ${LAUNCH_TARGET_NAMES[target]}`}>
                <button
                  type="button"
                  className="account-menu-launch-btn"
                  aria-label={`Switch to ${menuAccount.name} and open ${LAUNCH_TARGET_NAMES[target]}`}
                  onClick={() => { setAccountMenu(null); void switchToAccount(menuAccount.id, false, target); }}
                >
                  <GameEmblem target={target} />
                </button>
              </Tooltip>
            ))}
          </div>
          <span className="account-menu-divider" />
          <button role="menuitem" onClick={() => { navigate("edit"); setEditing(menuAccount.id); setName(menuAccount.nickname ?? ""); }}>Edit account</button>
          <button role="menuitem" className="is-danger" onClick={() => { navigate("remove"); setPendingRemove(menuAccount.id); }}>Remove account</button>
          <span className="account-menu-divider" />
          <button role="menuitem" onClick={() => navigate("add")}>Add account</button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

