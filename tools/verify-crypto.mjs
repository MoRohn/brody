#!/usr/bin/env node
/**
 * Synthetic local interoperability checks. No repository input, existing keys,
 * remote services or application settings. Only public metadata is printed.
 * Requires Node with ML-KEM and ML-DSA plus an OpenSSL 3.5+ peer on PATH.
 */
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const openssl = process.env.BRODY_OPENSSL || "openssl";
const temp = mkdtempSync(join(tmpdir(), "brody-interop-"));
function peer(args, input, reject = false) {
  const r = spawnSync(openssl, args, {
    input,
    timeout: 15000,
    shell: false,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  if (r.error || r.status !== (reject ? 1 : 0))
    throw Error(
      `Peer failed ${args[0]} ${args[1] ?? ""} (exit ${r.status}). Check BRODY_OPENSSL and local algorithm support.`,
    );
  return r.stdout;
}
const message = Buffer.from("Brody synthetic manifest, version 1");
const modified = Buffer.concat([message, Buffer.from("!")]);
const pub = join(temp, "public.pem"),
  sig = join(temp, "signature"),
  ct = join(temp, "ciphertext"),
  doc = join(temp, "manifest");
function publish(pair) {
  writeFileSync(pub, pair.publicKey.export({ type: "spki", format: "pem" }), { mode: 0o600 });
}
function checkSignature(pair, digest) {
  publish(pair);
  writeFileSync(sig, crypto.sign(digest, message, pair.privateKey));
  const args = ["pkeyutl", "-verify", "-rawin", "-pubin", "-inkey", pub, "-sigfile", sig, "-in", doc];
  if (digest) args.push("-digest", digest);
  writeFileSync(doc, message);
  peer(args);
  writeFileSync(doc, modified);
  peer(args, undefined, true);
}
try {
  const version = peer(["version"]).toString().trim().split("\n")[0];
  console.log(`Node ${process.version} (OpenSSL ${process.versions.openssl}) ↔ ${version}`);
  // Generate a legacy specimen with Web Crypto. Read it using the classic Node APIs.
  const { subtle } = crypto.webcrypto;
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const wrapper = await subtle.importKey(
    "spki",
    rsa.publicKey.export({ type: "spki", format: "der" }),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["wrapKey"],
  );
  const dataKey = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const wrapped = await subtle.wrapKey("raw", dataKey, wrapper, "RSA-OAEP");
  const iv = crypto.randomBytes(12);
  const encrypted = Buffer.from(await subtle.encrypt({ name: "AES-GCM", iv }, dataKey, message));
  const read = () => {
    const key = crypto.privateDecrypt(
      { key: rsa.privateKey, oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING },
      Buffer.from(wrapped),
    );
    const cipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    key.fill(0);
    cipher.setAuthTag(encrypted.subarray(-16));
    return Buffer.concat([cipher.update(encrypted.subarray(0, -16)), cipher.final()]);
  };
  assert(read().equals(message));
  encrypted[0] ^= 1;
  assert.throws(read);
  encrypted[0] ^= 1;
  const signer = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const legacy = crypto.sign("sha256", message, signer.privateKey);
  checkSignature(signer, "sha256");
  console.log("PASS  Legacy RSA-OAEP / AES-256-GCM read and tamper check, ECDSA peer verification and rejection");
  const kem = crypto.generateKeyPairSync("ml-kem-768");
  publish(kem);
  // OpenSSL sends the synthetic shared secret to stdout, never to a file or a log.
  const secret = peer(["pkeyutl", "-encap", "-pubin", "-inkey", pub, "-out", ct, "-secret", "-"]);
  const ciphertext = readFileSync(ct);
  const shared = crypto.decapsulate(kem.privateKey, ciphertext);
  assert(secret.length === 32 && crypto.timingSafeEqual(shared, secret));
  ciphertext[0] ^= 1;
  assert(!crypto.timingSafeEqual(crypto.decapsulate(kem.privateKey, ciphertext), secret));
  shared.fill(0);
  secret.fill(0);
  console.log("PASS  ML-KEM-768 peer encapsulation and local decapsulation, modified ciphertext yields a different secret");
  checkSignature(crypto.generateKeyPairSync("ml-dsa-65"), null);
  console.log("PASS  ML-DSA-65 local signing, peer verification and modified-message rejection");
  assert(read().equals(message));
  assert(crypto.verify("sha256", message, signer.publicKey, legacy));
  console.log("PASS  Original legacy payload and signature still readable after both probes");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
