// The wide "home" compartment: space on the drives, the battery, and when the last backup and restore test ran.
// Each line appears only when the computer reports it.

import { formatBytes, formatRuntime, formatWhen } from "@/home/format";
import type { PoolReading, StatusSnapshot, UpsReading } from "@/home/types";
import { BoxGlyph } from "./Mark";

interface Fact {
  readonly label: string;
  readonly value: string;
  readonly attention: boolean;
}

function driveFact(pool: PoolReading | null): Fact | null {
  if (pool === null || pool.free === null) return null;
  const total = pool.used === null ? null : pool.used + pool.free;
  const space = total === null ? `${formatBytes(pool.free)} free` : `${formatBytes(pool.free)} free of ${formatBytes(total)}`;
  if (pool.health !== null && pool.health !== "ONLINE") {
    return { label: "Drives", value: `${space}; one needs attention`, attention: true };
  }
  return { label: "Drives", value: space, attention: false };
}

function powerFact(ups: UpsReading | null): Fact | null {
  if (ups === null) return null;
  switch (ups.power) {
    case "Mains":
      return { label: "Power", value: "On mains power", attention: false };
    case "Charging":
      return { label: "Power", value: "On mains power, battery charging", attention: false };
    case "On battery":
      return {
        label: "Power",
        value: ups.runtime === null ? "Running on battery" : `Running on battery, about ${formatRuntime(ups.runtime)} left`,
        attention: true,
      };
    case "Battery low":
      return { label: "Power", value: "Battery almost empty", attention: true };
    case "Replace battery":
      return { label: "Power", value: "The battery needs replacing", attention: true };
    case "No UPS connected":
      return null;
  }
}

function dateFact(label: string, millis: number | null, now: number): Fact | null {
  if (millis === null) return null;
  return { label, value: formatWhen(millis, now), attention: false };
}

export function homeFacts(snapshot: StatusSnapshot, now: number): Fact[] {
  return [
    driveFact(snapshot.pool),
    powerFact(snapshot.ups),
    dateFact("Last backup", snapshot.lastBackup, now),
    dateFact("Restore test", snapshot.lastRestoreTest, now),
  ].filter((fact): fact is Fact => fact !== null);
}

export function HomeCompartment({ snapshot, className }: { readonly snapshot: StatusSnapshot | null; readonly className: string }) {
  const facts = snapshot === null ? [] : homeFacts(snapshot, snapshot.checkedAt);
  return (
    <li className={className}>
      <section aria-labelledby="home-heading" className="compartment flex h-full min-h-36 flex-col bg-paper-deep p-5 sm:p-6">
        <h2 id="home-heading" className="flex items-center gap-2.5 font-serif text-xl font-medium">
          <BoxGlyph className="size-5 text-accent" />
          The computer
        </h2>
        {snapshot !== null && facts.length === 0 ? (
          <p className="mt-auto pt-4 text-sm text-ink-soft">Details appear here once the computer reports them.</p>
        ) : null}
        {facts.length > 0 ? (
          <dl className="mt-auto grid grid-cols-1 gap-x-6 gap-y-3 pt-5 sm:grid-cols-2">
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0">
                <dt className="text-xs font-medium uppercase tracking-wider text-ink-soft">{fact.label}</dt>
                <dd className={`mt-0.5 text-[15px] leading-snug ${fact.attention ? "font-medium text-attention" : ""}`}>{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </section>
    </li>
  );
}
