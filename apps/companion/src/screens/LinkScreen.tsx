import { mergeDocuments, type MergeResult, type StoredDocument } from "@mimicbox/local-store";
import { exportVaultBackup, importVaultBackup, type Character } from "@mimicbox/ruleset-dnd5e";
import { answerDeviceLink, DEVICE_PROTOCOL, LanCodeError, offerDeviceLink, type DeviceLink } from "@mimicbox/table";
import { useEffect, useRef, useState } from "react";
import { go } from "../App";
import { QrCode, QrScanner } from "../components/qr";
import { linkSummary } from "../lib/linkSummary";
import { content, summaryFor, useApp } from "../lib/state";

/** Relays from the page address, for a group running its own: index.html?relay=wss://example. */
function relaysFromAddress(): string[] {
  return new URLSearchParams(location.search).getAll("relay").filter((u) => /^wss?:\/\//.test(u));
}

type Stage =
  | { name: "start" }
  | { name: "showing"; code: string; internet: boolean; accept: (reply: string) => Promise<void> }
  | { name: "replying"; reply: string; internet: boolean }
  | { name: "done"; lines: string[]; total: number };

/**
 * Linking a second device (ADR 0007): one device shows a code, the other reads it, and both swap their characters
 * directly. Each device merges what it gets: new characters are added and the newer copy of a shared one wins.
 */
export function LinkScreen() {
  const { vault, refresh } = useApp();
  const [stage, setStage] = useState<Stage>({ name: "start" });
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pasted, setPasted] = useState("");
  const [connected, setConnected] = useState(false);
  const [delivered, setDelivered] = useState(false);
  const link = useRef<DeviceLink | null>(null);

  useEffect(() => () => link.current?.close(), []);

  /** Sends this vault on every path that opens, and merges the first vault that arrives. */
  function exchange(l: DeviceLink) {
    link.current = l;
    let received = false;
    let acked = false;
    const finish = () => {
      // A moment's grace, so the last message leaves before the connection closes.
      if (received && acked) window.setTimeout(() => l.close(), 1500);
    };
    l.onOpen(async () => {
      setConnected(true);
      const all = await vault!.list();
      l.send({ t: "vault", v: DEVICE_PROTOCOL, key: l.key, backup: exportVaultBackup(all.map((e) => e.doc as unknown as Character), content) });
    });
    l.onMessage(async (m) => {
      if (m.t === "got") {
        acked = true;
        setDelivered(true);
        return finish();
      }
      if (received) return;
      received = true;
      // Checked exactly as an imported backup file is.
      let characters: Character[] = [];
      let problems: string[] = [];
      try {
        ({ characters, problems } = importVaultBackup(m.backup, content));
      } catch (e) {
        problems = [(e as Error).message];
      }
      const local = (await vault!.list()).map((e) => e.doc as unknown as Character);
      const result = mergeDocuments(local, characters);
      for (const old of result.replaced) await vault!.remove(old.id);
      for (const c of result.save) await vault!.put(c, summaryFor(c));
      await refresh();
      l.send({ t: "got", v: DEVICE_PROTOCOL, key: l.key });
      const total = new Set([...local.map((c) => c.id), ...result.save.map((c) => c.id)]).size;
      setStage({ name: "done", lines: linkSummary(result as MergeResult<StoredDocument>, problems), total });
      finish();
    });
  }

  async function showCode() {
    setError(null);
    setWorking(true);
    try {
      const l = await offerDeviceLink({ online: navigator.onLine, relays: relaysFromAddress() });
      exchange(l);
      setPasted("");
      setStage((s) => (s.name === "start" ? { name: "showing", code: l.code, internet: l.internet, accept: l.accept } : s));
    } catch (e) {
      setError(e instanceof LanCodeError ? e.message : "This device couldn't make a code. Check Wi-Fi is on, then try again.");
    } finally {
      setWorking(false);
    }
  }

  async function readCode(value: string) {
    setError(null);
    setWorking(true);
    try {
      const l = await answerDeviceLink(value, { online: navigator.onLine });
      setScanning(false);
      exchange(l);
      setStage((s) => (s.name === "start" ? { name: "replying", reply: l.reply, internet: l.internet } : s));
    } catch (e) {
      setError(e instanceof LanCodeError ? e.message : "That code can't be read. Copy all of it, or scan it again.");
    } finally {
      setWorking(false);
    }
  }

  async function readReply(value: string) {
    if (stage.name !== "showing") return;
    setError(null);
    try {
      await stage.accept(value);
      setScanning(false);
    } catch (e) {
      setError(e instanceof LanCodeError ? e.message : "That reply can't be read. Copy all of it, or scan it again.");
    }
  }

  const status = connected ? "Connected. Swapping characters…" : "Waiting for your other device…";

  return (
    <main className="screen">
      <button className="btn btn-quiet" onClick={() => go({ name: "vault" })}>
        Back to the vault
      </button>

      {stage.name === "start" && (
        <>
          <h1 style={{ marginTop: 12 }}>Link another device</h1>
          <p className="measure">
            Put the same characters on two devices, such as your phone and your laptop. The two swap characters directly, with no account or server. Afterwards
            both have every character, and where both have the same one, the newer copy is kept.
          </p>
          <div className="link-start">
            <section className="panel stack" aria-label="Show a code">
              <h2 style={{ margin: 0 }}>On the first device</h2>
              <p className="muted small">This device shows a code for the other one to scan.</p>
              <button className="btn btn-primary" onClick={() => void showCode()} disabled={!vault || working}>
                {working ? "Making a code…" : "Show a code on this device"}
              </button>
            </section>
            <section className="panel stack" aria-label="Read a code">
              <h2 style={{ margin: 0 }}>On the second device</h2>
              <p className="muted small">Read the code the first device shows.</p>
              <CodeReader
                scanLabel="Scan the code"
                inputLabel="Code from your other device"
                placeholder="Or paste the code"
                button="Read the code"
                scanning={scanning}
                setScanning={setScanning}
                value={pasted}
                setValue={setPasted}
                disabled={!vault || working}
                onRead={(v) => void readCode(v)}
              />
            </section>
          </div>
        </>
      )}

      {stage.name === "showing" && (
        <>
          <h1 style={{ marginTop: 12 }}>Scan this on your other device</h1>
          <div className="link-grid">
            <CodeCard code={stage.code} label="QR code for your other device" textLabel="Code for your other device" />
            <div className="stack">
              <p className="muted">On the other device, open Mimic Box, choose Link another device, then scan this code or paste it.</p>
              <p className="small" role="status">
                {status}
              </p>
              {!connected && (
                <section className="panel stack" aria-label="The other device's reply">
                  <h2 style={{ margin: 0 }}>{stage.internet ? "No internet?" : "Then read its reply"}</h2>
                  <p className="muted small">
                    {stage.internet
                      ? "On the same Wi-Fi without internet, the other device shows a reply. Scan it or paste it here."
                      : "This device is offline, so both devices need to be on the same Wi-Fi. The other device then shows a reply: scan it or paste it here."}
                  </p>
                  <CodeReader
                    scanLabel="Scan the reply"
                    inputLabel="Reply from your other device"
                    placeholder="Or paste the reply"
                    button="Connect"
                    scanning={scanning}
                    setScanning={setScanning}
                    value={pasted}
                    setValue={setPasted}
                    onRead={(v) => void readReply(v)}
                  />
                </section>
              )}
            </div>
          </div>
        </>
      )}

      {stage.name === "replying" && (
        <>
          <h1 style={{ marginTop: 12 }}>Connecting to your other device</h1>
          <div className="link-grid">
            <CodeCard code={stage.reply} label="QR code of your reply" textLabel="Your reply" />
            <div className="stack">
              <p className="muted">
                {stage.internet
                  ? "Connecting over the internet. If nothing happens in a few seconds, or there's no internet, show this reply to the other device: it scans it, or you paste it there."
                  : "Show this reply to your other device: it scans it, or you paste it there. Both devices need to be on the same Wi-Fi."}
              </p>
              <p className="small" role="status">
                {status}
              </p>
            </div>
          </div>
        </>
      )}

      {stage.name === "done" && (
        <>
          <h1 style={{ marginTop: 12 }}>Devices linked</h1>
          <p className="muted measure">
            This device now has {stage.total} character{stage.total === 1 ? "" : "s"}. Characters don't stay in step by themselves: link again after playing on the
            other device.
          </p>
          <ul className="rows link-summary" aria-label="What changed on this device">
            {stage.lines.map((line) => (
              <li key={line} className="roll-row">
                {line}
              </li>
            ))}
          </ul>
          <p className="muted small" role="status">
            {delivered ? "The other device has this device's characters too." : "Sending this device's characters…"}
          </p>
          <button className="btn btn-primary" onClick={() => go({ name: "vault" })}>
            Back to the vault
          </button>
        </>
      )}

      {error && <p className="notice">{error}</p>}
    </main>
  );
}

/** A code as a QR code, with its text to copy or share for a device without a camera. */
function CodeCard({ code, label, textLabel }: { code: string; label: string; textLabel: string }) {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator.share === "function";
  return (
    <div className="stack link-code">
      <QrCode text={code} label={label} level="L" />
      <div className="row">
        <input className="input" readOnly value={code} aria-label={textLabel} onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 0 }} />
        <button
          className="btn"
          onClick={() => {
            if (canShare) void navigator.share({ text: code }).catch(() => undefined);
            else
              void navigator.clipboard?.writeText(code).then(
                () => setCopied(true),
                () => setCopied(false),
              );
          }}
        >
          {canShare ? "Share" : copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function CodeReader(props: {
  scanLabel: string;
  inputLabel: string;
  placeholder: string;
  button: string;
  scanning: boolean;
  setScanning: (on: boolean) => void;
  value: string;
  setValue: (v: string) => void;
  disabled?: boolean;
  onRead: (value: string) => void;
}) {
  return (
    <>
      {props.scanning ? (
        <QrScanner
          accept={(value) => {
            if (!value.includes("MB-LINK1.")) return false;
            props.onRead(value);
            return true;
          }}
          onClose={() => props.setScanning(false)}
        />
      ) : (
        <button className="btn" onClick={() => props.setScanning(true)} disabled={props.disabled}>
          {props.scanLabel}
        </button>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          props.onRead(props.value);
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={props.value} onChange={(e) => props.setValue(e.target.value)} aria-label={props.inputLabel} placeholder={props.placeholder} />
        <button className="btn" disabled={!props.value.trim() || props.disabled}>
          {props.button}
        </button>
      </form>
    </>
  );
}
