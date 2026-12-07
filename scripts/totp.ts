// Prints the current TOTP code of a demo staff user (or of a raw base32 key). Local demo only.
import { totp } from "./lib/totp.ts";

const arg = Deno.args[0];
if (!arg) {
  console.error("usage: npm run demo:totp -- <email | base32 key>");
  Deno.exit(1);
}
let secret = arg;
if (arg.includes("@")) {
  const secrets = JSON.parse(await Deno.readTextFile(new URL("../supabase/demo/.staff-totp.json", import.meta.url)));
  secret = secrets[arg];
  if (!secret) {
    console.error(`No demo secret for ${arg}: run npm run demo:staff first`);
    Deno.exit(1);
  }
}
console.log(await totp(secret));
