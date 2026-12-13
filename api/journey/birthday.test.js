const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const source = fs.readFileSync(path.join(__dirname, "index.js"), "utf8");
const album = "4-month-birthday";
const blobName = `${album}/12345678-1234-1234-1234-123456789abc.jpg`;
const photo = {
  id: "birthday_test",
  category: "birthday-photo",
  album,
  blobName,
  caption: "Four months",
  order: 1
};

function fixture() {
  const state = {
    records: [structuredClone(photo), { id: "public", category: "photo", album: "wedding-usa", url: "public.jpg" }],
    blobs: new Map([[blobName, { body: Buffer.from("image bytes"), contentType: "image/jpeg" }]]),
    publicAccess: undefined,
    storageCalls: 0,
    queries: 0,
    errors: [],
    signatures: []
  };
  const env = {
    SITE_ACCESS_USERNAME: "family",
    SITE_ACCESS_PASSWORD: "test-password",
    SITE_ACCESS_SECRET: "test-signing-key",
    BABY_SHOWER_ACCESS_USERNAME: "shower",
    BABY_SHOWER_ACCESS_PASSWORD: "shower-password",
    STORAGE_CONNECTION_STRING: "AccountName=teststorage;AccountKey=dGVzdA==",
    COSMOS_CONNECTION_STRING: "test-cosmos"
  };
  const notFound = () => Object.assign(new Error("Not found"), { statusCode: 404, code: 404 });
  const database = {
    items: {
      query(spec) {
        state.queries++;
        const query = typeof spec === "string" ? spec : spec.query;
        const params = Object.fromEntries((spec.parameters || []).map(p => [p.name, p.value]));
        let records = state.records;
        if (query.includes("activeTokens")) {
          records = params["@token"] === "valid-admin" ? [{ id: "admin", username: "admin" }] : [];
        } else if (params["@cat"]) {
          records = records.filter(r => r.category === params["@cat"]);
        } else if (query.includes("c.category = 'photo'")) {
          records = records.filter(r => r.category === "photo");
        }
        if (params["@album"]) records = records.filter(r => r.album === params["@album"]);
        return { fetchAll: async () => ({ resources: structuredClone(records) }) };
      },
      async upsert(record) {
        state.records = state.records.filter(r => r.id !== record.id);
        state.records.push(structuredClone(record));
      },
      async create(record) {
        state.records.push(structuredClone(record));
      }
    },
    item(id, category) {
      return {
        async read() {
          const record = state.records.find(r => r.id === id && r.category === category);
          if (!record) throw notFound();
          return { resource: structuredClone(record) };
        },
        async delete() {
          state.records = state.records.filter(r => !(r.id === id && r.category === category));
        }
      };
    }
  };
  const storage = {
    async createIfNotExists() { state.created = true; },
    async getProperties() { return { blobPublicAccess: state.publicAccess }; },
    getBlockBlobClient(name) {
      return {
        async getProperties() {
          const blob = state.blobs.get(name);
          if (!blob) throw notFound();
          return { contentLength: blob.length ?? blob.body.length, contentType: blob.contentType };
        },
        async downloadToBuffer(offset = 0, count) {
          const blob = state.blobs.get(name);
          if (!blob) throw notFound();
          state.lastDownload = { offset, count };
          return blob.body.subarray(offset, count === undefined ? undefined : offset + count);
        },
        async deleteIfExists() { return { succeeded: state.blobs.delete(name) }; }
      };
    }
  };
  const modules = {
    "@azure/cosmos": { CosmosClient: class { database() { return { container: () => database }; } } },
    crypto,
    otplib: {},
    qrcode: {},
    "@azure/communication-email": {},
    "@azure/storage-blob": {
      BlobServiceClient: {
        fromConnectionString() {
          state.storageCalls++;
          return { getContainerClient(name) { state.containerName = name; return storage; } };
        }
      },
      StorageSharedKeyCredential: class {},
      BlobSASPermissions: { parse: value => value },
      generateBlobSASQueryParameters(options) {
        state.signatures.push(options);
        return { toString: () => `sp=${options.permissions}&sig=test` };
      }
    }
  };
  const sandbox = { module: { exports: {} }, require: name => modules[name], process: { env }, Buffer, URL, console };
  vm.runInNewContext(source, sandbox, { filename: "journey/index.js" });
  async function invoke(action, options = {}) {
    const context = { bindingData: { action }, log: { error: (...args) => state.errors.push(args) } };
    await sandbox.module.exports(context, { method: "GET", headers: {}, query: {}, ...options });
    const response = context.res;
    return { ...response, data: Buffer.isBuffer(response.body) ? null : JSON.parse(response.body || "{}") };
  }
  function cookie(scope = "family", expiresAt = Date.now() + 60000, username = env.SITE_ACCESS_USERNAME) {
    const payload = Buffer.from(JSON.stringify({ username, scope, expiresAt })).toString("base64url");
    const signature = crypto.createHmac("sha256", env.SITE_ACCESS_SECRET).update(payload).digest("base64url");
    return { cookie: `shravek_family_access=${payload}.${signature}` };
  }
  return { state, env, invoke, cookie, admin: { authorization: "Bearer valid-admin" } };
}

test("birthday metadata and image bytes require login before touching data/storage", async () => {
  const f = fixture();
  for (const action of ["birthday-photos", "birthday-photo"]) {
    const response = await f.invoke(action, { query: { name: blobName } });
    assert.equal(response.status, 401);
    assert.equal(response.headers["Cache-Control"], "no-store");
  }
  assert.equal(f.state.queries, 0);
  assert.equal(f.state.storageCalls, 0);
});

test("expired, tampered, wrong-scope and wrong-user cookies cannot view photos", async () => {
  const f = fixture();
  const cookies = [
    f.cookie("family", Date.now() - 1),
    f.cookie("babyshower"),
    f.cookie("family", Date.now() + 60000, "other"),
    { cookie: `${f.cookie().cookie}tampered` },
    { cookie: "shravek_family_access=invalid" }
  ];
  for (const headers of cookies) {
    assert.equal((await f.invoke("birthday-photos", { headers })).status, 401);
    assert.equal((await f.invoke("birthday-photo", { headers, query: { name: blobName } })).status, 401);
  }
});

test("existing family login opens the private album; logout clears the family cookie", async () => {
  const f = fixture();
  const login = await f.invoke("site-login", {
    method: "POST", body: { username: "family", password: "test-password", page: "/4-month-birthday" }
  });
  assert.equal(login.status, 200);
  assert.match(login.headers["Set-Cookie"], /HttpOnly; Secure; SameSite=Lax/);
  const headers = { cookie: login.headers["Set-Cookie"].split(";")[0] };
  assert.equal((await f.invoke("birthday-photos", { headers })).status, 200);
  const logout = await f.invoke("site-logout", { method: "POST" });
  assert.match(logout.headers["Set-Cookie"], /Max-Age=0/);
  assert.equal((await f.invoke("birthday-photos")).status, 401);
});

test("family metadata is ordered and only contains authenticated proxy URLs", async () => {
  const f = fixture();
  f.state.records.push({ ...photo, id: "earlier", order: 0 });
  const result = await f.invoke("birthday-photos", { headers: f.cookie() });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.photos.map(p => p.id), ["earlier", "birthday_test"]);
  for (const p of result.data.photos) {
    assert.equal(p.album, album);
    assert.equal(p.url, `/api/journey/birthday-photo?name=${encodeURIComponent(blobName)}`);
    assert.equal(p.blobName, undefined);
  }
  assert.equal(result.headers["Cache-Control"], "no-store");
});

test("curated birthday hero and portrait flags are preserved without changing photo order", async () => {
  const f = fixture();
  f.state.records[0].hero = true;
  f.state.records[0].portrait = true;
  const result = await f.invoke("birthday-photos", { headers: f.cookie() });
  assert.equal(result.data.photos[0].hero, true);
  assert.equal(result.data.photos[0].portrait, true);
  assert.equal(result.data.photos[0].order, 1);
});

test("public all/photos responses never include birthday metadata", async () => {
  const f = fixture();
  const all = await f.invoke("all");
  assert.deepEqual(all.data.data.photos.map(p => p.id), ["public"]);
  const photos = await f.invoke("photos");
  assert.deepEqual(photos.data.photos.map(p => p.id), ["public"]);
  const birthday = await f.invoke("photos", { query: { album } });
  assert.deepEqual(birthday.data.photos, []);
});

test("image bytes are proxied without redirects or public caching", async () => {
  const f = fixture();
  const result = await f.invoke("birthday-photo", { headers: f.cookie(), query: { name: blobName } });
  assert.equal(result.status, 200);
  assert.equal(result.body.toString(), "image bytes");
  assert.equal(result.headers["Content-Type"], "image/jpeg");
  assert.equal(result.headers["Content-Length"], String(result.body.length));
  assert.equal(result.headers["Cache-Control"], "private, no-store");
  assert.equal(result.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(result.headers.Location, undefined);
  assert.equal(f.state.containerName, "private-birthday-photos");
});

test("invalid paths and missing photos fail explicitly", async () => {
  const f = fixture();
  for (const name of ["../photos/public.jpg", "https://example.com/image.jpg", blobName + "?sig=x", "other/test.jpg"]) {
    assert.equal((await f.invoke("birthday-photo", { headers: f.cookie(), query: { name } })).status, 400);
  }
  f.state.blobs.clear();
  assert.equal((await f.invoke("birthday-photo", { headers: f.cookie(), query: { name: blobName } })).status, 404);
});

test("uploads, registration and deletion require admin, not just family access", async () => {
  const f = fixture();
  for (const headers of [{}, f.cookie(), { authorization: "Bearer invalid" }]) {
    for (const [action, method] of [["upload-url", "POST"], ["birthday-photos", "POST"], ["birthday-photos", "DELETE"]]) {
      const result = await f.invoke(action, { method, headers, body: { album, fileName: "photo.jpg" }, query: { id: photo.id } });
      assert.equal(result.status, 401);
    }
  }
  assert.equal(f.state.storageCalls, 0);
});

test("birthday SAS is private-container, random-name and create/write-only", async () => {
  const f = fixture();
  const result = await f.invoke("upload-url", {
    method: "POST", headers: f.admin,
    body: { album, fileName: "../../photo.jpg", contentType: "image/jpeg", folder: "photos/public" }
  });
  assert.equal(result.status, 200);
  assert.equal(f.state.created, true);
  assert.equal(f.state.containerName, "private-birthday-photos");
  assert.match(result.data.blobName, /^4-month-birthday\/[a-f0-9-]{36}\.jpg$/);
  assert.match(result.data.uploadUrl, /^https:\/\/teststorage\.blob\.core\.windows\.net\/private-birthday-photos\//);
  assert.equal(f.state.signatures[0].permissions, "cw");
  assert.equal(f.state.signatures[0].containerName, "private-birthday-photos");
  assert.equal(f.state.signatures[0].expiresOn - f.state.signatures[0].startsOn, 10 * 60 * 1000);
  assert.equal(result.headers["Cache-Control"], "no-store");
});

test("existing public hero upload behavior is preserved", async () => {
  const f = fixture();
  const result = await f.invoke("upload-url", {
    method: "POST", headers: f.admin,
    body: { fileName: "hero.jpg", contentType: "image/jpeg", folder: "hero" }
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.blobUrl, "https://teststorage.blob.core.windows.net/photos/hero/hero.jpg");
  assert.equal(f.state.signatures[0].containerName, "photos");
});

test("unsupported and mismatched image types cannot get birthday upload URLs", async () => {
  const f = fixture();
  for (const body of [
    { fileName: "image.svg", contentType: "image/svg+xml" },
    { fileName: "image.jpg", contentType: "text/html" },
    { fileName: "image.png", contentType: "image/jpeg" },
    { fileName: "image.constructor", contentType: "image/jpeg" }
  ]) {
    assert.equal((await f.invoke("upload-url", { method: "POST", headers: f.admin, body: { album, ...body } })).status, 400);
  }
  assert.equal(f.state.storageCalls, 0);
});

test("registration validates storage properties and is idempotent for a blob", async () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    const result = await f.invoke("birthday-photos", {
      method: "POST", headers: f.admin, body: { blobName, caption: " New memory ", order: 2 }
    });
    assert.equal(result.status, 200);
    assert.equal(result.data.photo.caption, "New memory");
    assert.match(result.data.photo.url, /^\/api\/journey\/birthday-photo\?/);
  }
  assert.equal(f.state.records.filter(r => r.id === `birthday_${blobName.split("/").pop()}`).length, 1);
});

test("registration rejects external URLs, traversal, oversized captions and invalid ordering", async () => {
  const f = fixture();
  for (const body of [
    { blobName: "https://example.com/public.jpg" },
    { blobName: "../public.jpg" },
    { blobName, caption: "a".repeat(301) },
    { blobName, caption: {} },
    { blobName, order: -1 },
    { blobName, order: 0.5 },
    { blobName, order: "2" }
  ]) {
    assert.equal((await f.invoke("birthday-photos", { method: "POST", headers: f.admin, body })).status, 400);
  }
});

test("30 MB limit is exact; oversized, empty or wrong-type blobs cannot be registered or served", async () => {
  const f = fixture();
  const blob = f.state.blobs.get(blobName);
  blob.length = 30 * 1024 * 1024;
  assert.equal((await f.invoke("birthday-photos", { method: "POST", headers: f.admin, body: { blobName } })).status, 200);
  for (const update of [{ length: 30 * 1024 * 1024 + 1 }, { length: 0 }, { length: 10, contentType: "text/html" }]) {
    Object.assign(blob, update);
    assert.equal((await f.invoke("birthday-photos", { method: "POST", headers: f.admin, body: { blobName } })).status, 400);
    assert.equal((await f.invoke("birthday-photo", { headers: f.cookie(), query: { name: blobName } })).status, 400);
  }
});

test("public container configuration fails closed for upload and image reads", async () => {
  const f = fixture();
  f.state.publicAccess = "blob";
  const upload = await f.invoke("upload-url", {
    method: "POST", headers: f.admin, body: { album, fileName: "photo.jpg", contentType: "image/jpeg" }
  });
  assert.equal(upload.status, 500);
  assert.match(upload.data.error, /public access disabled/);
  assert.equal(f.state.signatures.length, 0);
  const image = await f.invoke("birthday-photo", { headers: f.cookie(), query: { name: blobName } });
  assert.equal(image.status, 500);
  assert.equal(Buffer.isBuffer(image.body), false);
  assert.equal(f.state.errors.length, 2);
});

test("missing storage configuration fails explicitly", async () => {
  const f = fixture();
  delete f.env.STORAGE_CONNECTION_STRING;
  const result = await f.invoke("birthday-photo", { headers: f.cookie(), query: { name: blobName } });
  assert.equal(result.status, 500);
  assert.match(result.data.error, /Storage is not configured/);
});

test("admin deletion removes private bytes and metadata, not public photos", async () => {
  const f = fixture();
  const result = await f.invoke("birthday-photos", { method: "DELETE", headers: f.admin, query: { id: photo.id } });
  assert.equal(result.status, 200);
  assert.equal(f.state.blobs.has(blobName), false);
  assert.deepEqual(f.state.records.map(p => p.id), ["public"]);
  assert.equal((await f.invoke("birthday-photo", { headers: f.cookie(), query: { name: blobName } })).status, 404);
  assert.equal((await f.invoke("birthday-photos", { method: "DELETE", headers: f.admin, query: { id: photo.id } })).status, 404);
});

test("generic mutation endpoints cannot read, change or delete private records", async () => {
  const f = fixture();
  const update = await f.invoke("timeline", {
    method: "PUT", body: { id: photo.id, category: "birthday-photo", caption: "changed" }
  });
  assert.equal(update.status, 400);
  const remove = await f.invoke("travel", {
    method: "DELETE", query: { id: photo.id, category: "birthday-photo" }
  });
  assert.equal(remove.status, 400);
  assert.equal(f.state.records.find(r => r.id === photo.id).caption, "Four months");
});

test("admin can view metadata and bytes without a family cookie", async () => {
  const f = fixture();
  assert.equal((await f.invoke("birthday-photos", { headers: f.admin })).status, 200);
  assert.equal((await f.invoke("birthday-photo", { headers: f.admin, query: { name: blobName } })).status, 200);
});

test("birthday videos retain their media type and use private URLs", async () => {
  const f = fixture();
  const videoName = blobName.replace(".jpg", ".mp4");
  f.state.blobs.set(videoName, { body: Buffer.from("0123456789"), contentType: "video/mp4" });
  const result = await f.invoke("birthday-photos", {
    method: "POST", headers: f.admin, body: { blobName: videoName, order: 2 }
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.photo.type, "video");
  assert.match(result.data.photo.url, /^\/api\/journey\/birthday-photo/);
  const upload = await f.invoke("upload-url", {
    method: "POST", headers: f.admin, body: { album, fileName: "clip.MP4", contentType: "video/mp4" }
  });
  assert.equal(upload.status, 200);
  assert.match(upload.data.blobName, /\.mp4$/);
});

test("videos support bounded, open-ended and suffix byte ranges for seeking", async () => {
  const f = fixture();
  const name = blobName.replace(".jpg", ".mp4");
  f.state.blobs.set(name, { body: Buffer.from("0123456789"), contentType: "video/mp4" });
  for (const [range, expected, contentRange] of [
    ["bytes=2-5", "2345", "bytes 2-5/10"],
    ["bytes=5-", "56789", "bytes 5-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=8-999", "89", "bytes 8-9/10"],
    ["bytes=0-0", "0", "bytes 0-0/10"]
  ]) {
    const result = await f.invoke("birthday-photo", { headers: { ...f.cookie(), range }, query: { name } });
    assert.equal(result.status, 206);
    assert.equal(result.body.toString(), expected);
    assert.equal(result.headers["Content-Range"], contentRange);
    assert.equal(result.headers["Content-Length"], String(expected.length));
    assert.equal(result.headers["Accept-Ranges"], "bytes");
    assert.equal(result.headers["Cache-Control"], "private, no-store");
  }
});

test("invalid or unsatisfiable ranges return 416, and ranges cannot bypass authentication", async () => {
  const f = fixture();
  for (const range of ["bytes=99-", "bytes=8-2", "bytes=-0", "bytes=-", "bytes=0-1,4-5", "invalid"]) {
    const result = await f.invoke("birthday-photo", { headers: { ...f.cookie(), range }, query: { name: blobName } });
    assert.equal(result.status, 416);
    assert.equal(result.headers["Content-Range"], "bytes */11");
  }
  assert.equal((await f.invoke("birthday-photo", { headers: { range: "bytes=0-1" }, query: { name: blobName } })).status, 401);
});

test("large video ranges are capped at 8 MB and videos above 128 MB are rejected", async () => {
  const f = fixture();
  const name = blobName.replace(".jpg", ".mp4");
  const blob = { body: Buffer.from("video"), contentType: "video/mp4", length: 128 * 1024 * 1024 };
  f.state.blobs.set(name, blob);
  const registration = await f.invoke("birthday-photos", { method: "POST", headers: f.admin, body: { blobName: name } });
  assert.equal(registration.status, 200);
  const result = await f.invoke("birthday-photo", { headers: { ...f.cookie(), range: "bytes=0-" }, query: { name } });
  assert.equal(result.status, 206);
  assert.equal(f.state.lastDownload.count, 8 * 1024 * 1024);
  blob.length++;
  assert.equal((await f.invoke("birthday-photos", { method: "POST", headers: f.admin, body: { blobName: name } })).status, 400);
});
