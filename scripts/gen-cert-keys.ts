// Prints a new Ed25519 key pair for certificate signing.
// Put CERT_SIGNING_KEY in supabase/functions/.env (and `supabase secrets set` in prod);
// publish CERT_PUBLIC_KEY so anyone can verify certificates.
import { generateKeyPair } from "../supabase/functions/_shared/certificate.ts";

const { privateKey, publicKey } = await generateKeyPair();
console.log(`CERT_SIGNING_KEY=${privateKey}`);
console.log(`CERT_PUBLIC_KEY=${publicKey}`);
