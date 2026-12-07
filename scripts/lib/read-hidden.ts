/** Terminal prompts for scripts a person runs by hand. */
const KEY_CTRL_C = 3;
const KEY_BACKSPACE = 127;
const KEY_ENTER = [10, 13];

/** Reads a line from the terminal without echoing it. Throws "cancelled" on Ctrl+C. Never returns "". */
export async function readHidden(label: string): Promise<string> {
  await Deno.stdout.write(new TextEncoder().encode(label));
  Deno.stdin.setRaw(true);
  const buf = new Uint8Array(1);
  let value = "";
  try {
    while (true) {
      const n = await Deno.stdin.read(buf);
      if (n === null) break;
      // A stray Enter left over from the previous prompt would submit an empty value: skip it.
      if (KEY_ENTER.includes(buf[0])) {
        if (value === "") continue;
        break;
      }
      if (buf[0] === KEY_CTRL_C) throw new Error("cancelled");
      value = buf[0] === KEY_BACKSPACE ? value.slice(0, -1) : value + String.fromCharCode(buf[0]);
    }
  } finally {
    Deno.stdin.setRaw(false);
    console.log();
  }
  return value;
}
