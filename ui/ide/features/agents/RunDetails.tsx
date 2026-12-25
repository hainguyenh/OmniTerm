/** A background run: what it is, whether it still runs, its command and what it printed. */
import type { ReactNode } from "react";
import type { AgentBackgroundTask, AgentEntry } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Dialog, Icon, Spinner } from "@/ui";
import { formatDuration } from "./conversation";
import { OutputBlock } from "./OutputBlock";
import { useNow } from "./useNow";
import styles from "./RunDetails.module.css";

function Elapsed({ since }: { since: number }) {
  const now = useNow(1000);
  return <span className={styles.elapsed}>{formatDuration(Math.max(0, now - since))}</span>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <h4 className={styles.heading}>{title}</h4>
      {children}
    </section>
  );
}

export function RunDetails({ selected, running, entries, close }: {
  selected: AgentBackgroundTask;
  running: AgentBackgroundTask[];
  entries?: AgentEntry[];
  close: () => void;
}) {
  const tx = useTx();
  const live = running.find((run) => run.id === selected.id);
  const run = live ?? selected;
  const entry = entries?.findLast((e) => e.type === "tool" && e.id === (run.toolUseId ?? run.id));
  const tool = entry?.type === "tool" && entry.kind === "execute" ? entry : null;
  const command = run.command || tool?.title;
  const output = run.output || tool?.output;
  return (
    <Dialog open onClose={close} title={tx("Run details")} width="min(94vw, 720px)"
      buttons={[{ label: tx("Close"), role: "cancel" }]}>
      <div className={styles.details}>
        <header className={styles.head}>
          <h3 className={styles.name}>{run.description || run.kind}</h3>
          <div className={styles.state}>
            <span role="status" className={styles.status}>
              {/* The words say it: the mark is for the eye. */}
              <span aria-hidden="true">{live ? <Spinner size={11} /> : <Icon name="minus" size={13} />}</span>
              {live ? tx("Running") : tx("No longer running")}
            </span>
            {live?.startedMs != null && <Elapsed since={live.startedMs} />}
          </div>
        </header>
        <Section title={tx("Command")}>
          {command ? (
            <OutputBlock text={command} label={tx("Command")} copyTitle={tx("Copy command")} />
          ) : (
            <p className={styles.empty}>{tx("Command not reported")}</p>
          )}
        </Section>
        <Section title={tx("Output")}>
          {output ? (
            <div className={styles.output}>
              <OutputBlock text={output} label={tx("Output")} copyTitle={tx("Copy output")} />
            </div>
          ) : (
            <p className={styles.empty}>{live ? tx("No output reported yet") : tx("No output reported")}</p>
          )}
        </Section>
      </div>
    </Dialog>
  );
}
