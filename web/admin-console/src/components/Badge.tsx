import type { Tone } from "../lib/tones";
import { titleCase } from "../lib/format";

export function Badge({ tone, children }: { tone: Tone; children: string }) {
  return <span className={`badge badge-${tone}`}>{titleCase(children)}</span>;
}
