// The read-only shell a chapter's agent may run in the lab folder it was started in (its temp "agent-lab" folder, which
// the agent is told is its whole workspace). Shared by the Claude and FortiAgent approvals so both judge a command the same
// way. Each &&, || or ; part must match one shape in full (a ( ... ) group tolerates its wrapping parens); a path is a folder-relative name or the lab folder's own path,
// never "..", "~" or any other absolute path. A reply to an ls of the lab folder is a read, not a write.
const LAB_FOLDER = String.raw`(?:/private)?/var/folders/[\w/-]+(?:\.[\w-]+)*/agent-lab(?:/(?!\.\.?(?:/|$))[\w.-]+)*`;
const REL = String.raw`(?!/|~|\.\.)[\w./*-]+`;
const PATH = String.raw`(?:${REL}|${LAB_FOLDER})`;

export const LAB_READ_SHELL = {
  // What a refused agent reads (and a picture may show): short, no regular expression.
  describe: 'this lab shell only allows read-only commands such as ls, cat and head',
  segments: [
  String.raw`ls(?: -[a-zA-Z]+)?(?: ${PATH})*(?: 2>/dev/null)?(?: \| head(?: -\d+)?)?`,
  String.raw`pwd`,
  // cat takes one or more lab-relative (or lab-folder) names; a glob stays inside the folder.
  String.raw`cat ${PATH}(?: ${PATH})*(?: 2>/dev/null)?(?: \| head(?: -\d+)?)?`,
  // A wait and a label: harmless, no redirect or substitution (the agent's own pauses while it checks a result).
  String.raw`sleep \d+(?:\.\d+)?`,
  // The tail of a read pipe inside a ( ... ) group: "head -50)" after "cat README* | " (the kit splits on the pipe).
  String.raw`head(?: -\d+)?`,
  // Is a command installed: "which fortisoar csadm 2>/dev/null". Names only, no paths.
  String.raw`which(?: [\w.-]+)+(?: 2>/dev/null)?`,
  String.raw`echo [\w ,.:-]*`,
  // find, read-only: only its listing options (no -exec, -delete or -print0 shapes).
  String.raw`find \.(?: -maxdepth \d+| -not -path '[^'&|;]*'| -name '[^'&|;]*'| -type [fd])*(?: \| head(?: -\d+)?)?`,
] };

/** True when every part of a shell command is a read-only shape of LAB_READ_SHELL (at most 4 parts). */
export function readOnlyLabCommand(command: string): boolean {
  const parts = command.trim().split(/\s*(?:&&|\|\||;)\s*/);
  if (parts.length > 4) return false;
  return parts.every((p) => LAB_READ_SHELL.segments.some((s) => new RegExp(`^(?:${s})$`).test(p.trim())));
}
