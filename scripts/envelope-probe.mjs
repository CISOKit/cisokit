// Run via stdin inside a disposable Compose API container. No cloud endpoints or operator keys.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";

async function probe() {
  assert(!process.env.DATABASE_URL && !process.env.EVIDENCE_BUCKET && !process.env.KMS_KEY_ID);
  assert.match(process.env.PUBLIC_ORIGIN, /^http:\/\/127\.0\.0\.1:\d+$/);
  const destination = { ...process.env, TENANT_ID: randomUUID() };
  const { seal, open, index, wrapper } = await import("./selfhost/crypto.mjs");
  const kek = randomBytes(32);
  const source = randomUUID();
  const context = { tenant: source, version: "1", purpose: "cisokit-data" };
  const operations = [];
  let denyWrap = true;
  const deniedContexts = [];
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/x-amz-json-1.1");
    try {
      let body = "";
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      assert(input.KeyId === source);
      const op = req.headers["x-amz-target"];
      if (op === "TrentService.Encrypt" && denyWrap) {
        operations.push("denied");
        return res.writeHead(400).end('{"__type":"AccessDeniedException"}');
      }
      if (op === "TrentService.Decrypt" &&
          (input.EncryptionContext.tenant !== source || input.EncryptionContext.version !== "1")) {
        deniedContexts.push(input.EncryptionContext);
        return res.writeHead(400).end('{"__type":"InvalidCiphertextException"}');
      }
      assert.deepEqual(input.EncryptionContext, context);
      operations.push(op);
      if (op === "TrentService.Encrypt") {
        const box = seal(kek, context, Buffer.from(input.Plaintext, "base64"));
        res.end(JSON.stringify({ CiphertextBlob: Buffer.from(box).toString("base64") }));
      } else {
        assert(op === "TrentService.Decrypt");
        const box = Buffer.from(input.CiphertextBlob, "base64").toString();
        res.end(JSON.stringify({ Plaintext: open(kek, context, box).toString("base64") }));
      }
    } catch {
      res.writeHead(400).end("{}");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    TENANT_ID: source, KMS_KEY_ID: source, AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: randomUUID(), AWS_SECRET_ACCESS_KEY: randomUUID(),
    AWS_ENDPOINT_URL_KMS: "http://127.0.0.1:" + server.address().port,
    AWS_EC2_METADATA_DISABLED: "true",
  });
  const { initialize, repository, tx, secret } = await import("./selfhost/db.mjs");
  const { upload, download } = await import("./selfhost/storage.mjs");
  const { exportRecords } = await import("./selfhost/archive.mjs");
  await assert.rejects(initialize(), { name: "AccessDeniedException" });
  await tx(async c => assert.equal((await c.query("SELECT 1 FROM tenant_keys")).rowCount, 0));
  denyWrap = false;
  const ring = await initialize();
  const object = randomUUID(), bytes = randomBytes(128), email = randomUUID();
  await upload(ring, object, bytes);
  const id = await repository(ring).put("people", { Email: email, object });
  const reopened = await initialize();
  assert.deepEqual(operations, ["denied", "TrentService.Encrypt", "TrentService.Decrypt"]);
  assert(reopened.key.equals(ring.key));
  const lookup = index(ring.key, email);
  await tx(async c => {
    const { rows } = await c.query("SELECT wrapped,lookup,ciphertext FROM tenant_keys JOIN records USING(tenant,version) WHERE id=$1", [id]);
    assert(rows.length === 1 && !rows[0].wrapped.equals(ring.key));
    assert(rows[0].lookup === lookup && !rows[0].ciphertext.includes(email));
    for (const [tenant, version] of [[destination.TENANT_ID, 1], [source, 2]]) {
      await assert.rejects(wrapper(tenant, version, null, source).unwrap(rows[0].wrapped),
        { name: "InvalidCiphertextException" });
      assert.deepEqual(deniedContexts.shift(), { ...context, tenant, version: String(version) });
    }
  });
  assert.deepEqual(await download(reopened, object), bytes);
  // Relocate an intact sealed object. S3 must accept the write and GCM must reject the new ID.
  const { S3Client, GetObjectCommand, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const storage = new S3Client({
    endpoint: "http://store:8333", forcePathStyle: true, region: "us-east-1",
    credentials: { accessKeyId: "cisokit", secretAccessKey: secret("storage") },
  });
  const target = randomUUID();
  const readRaw = async id => {
    const response = await storage.send(new GetObjectCommand({ Bucket: "cisokit", Key: source + "/" + id }));
    return response.Body.transformToString();
  };
  const sealed = await readRaw(object);
  assert(sealed.startsWith("1.") && !sealed.includes(bytes.toString("base64")));
  await storage.send(new PutObjectCommand({ Bucket: "cisokit", Key: source + "/" + target, Body: sealed }));
  assert(await readRaw(target) === sealed);
  await assert.rejects(download(reopened, target), /authenticate data/);
  storage.destroy();
  await assert.rejects(download({ keys: new Map([[2, ring.key]]) }, object), /Key version unavailable/);
  await assert.rejects(download({ keys: new Map([[1, randomBytes(32)]]) }, object));
  const passphrase = randomUUID();
  const bundle = await exportRecords(repository(reopened), key => download(reopened, key), passphrase);
  // The restore CLI deliberately accepts only local destinations. Verify via a fresh process.
  function child(args, data) {
    const result = spawnSync(process.execPath, args, {
      env: destination, input: JSON.stringify(data), timeout: 30000, stdio: ["pipe", "ignore", "ignore"],
    });
    assert(result.status === 0);
  }
  child(["selfhost/restore.mjs"], { passphrase, bundle });
  child(["--input-type=module", "-e", `
    import { initialize, repository } from "./selfhost/db.mjs";
    import { download } from "./selfhost/storage.mjs";
    import { index } from "./selfhost/crypto.mjs";
    import { readFileSync } from "node:fs";
    const { email, id, object, bytes, lookup } = JSON.parse(readFileSync(0));
    const ring = await initialize();
    const rows = await repository(ring).list("people", email.toUpperCase());
    const file = await download(ring, object);
    process.exit(+(rows.length !== 1 || rows[0].id !== id || rows[0].object !== object ||
      rows[0].Email !== email || index(ring.key, email) === lookup || file.toString("base64") !== bytes));
  `], { email, id, object, lookup, bytes: bytes.toString("base64") });
  server.close();
}
probe().then(() => process.exit(0), error => {
  console.error("Local envelope probe failed", error.stack?.match(/\[eval\d*\]:\d+/)?.[0] ?? "");
  process.exit(1);
});
