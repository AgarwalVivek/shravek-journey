const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..", "..");
const script = name => fs.readFileSync(path.join(root, "js", name), "utf8");
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

class Element {
  constructor() {
    this.children = [];
    this.events = {};
    this.selectors = new Map();
    this.properties = {};
    this.style = { setProperty: (name, value) => { this.properties[name] = value; } };
    this.classList = { add() {}, remove() {} };
    this.hidden = true;
    this.value = "";
    this.disabled = false;
  }
  addEventListener(name, callback) { this.events[name] = callback; }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  pause() { this.paused = true; }
  querySelector(name) {
    if (!this.selectors.has(name)) this.selectors.set(name, new Element());
    return this.selectors.get(name);
  }
  focus() {}
  remove() { this.removed = true; }
  reset() { this.wasReset = true; }
}

function documentFixture(ids, createMissing = false) {
  const nodes = new Map(ids.map(id => [id, new Element()]));
  return {
    nodes,
    document: {
      documentElement: new Element(),
      head: new Element(),
      body: new Element(),
      getElementById(id) {
        if (!nodes.has(id) && createMissing) nodes.set(id, new Element());
        return nodes.get(id) || null;
      },
      createElement: () => new Element(),
      createDocumentFragment: () => new Element(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    }
  };
}

async function loadAlbum(pathname, search = "", photos = [], status = 200) {
  const dom = documentFixture([], true);
  const calls = [];
  const sandbox = {
    document: dom.document,
    URLSearchParams,
    navigator: {},
    location: { pathname, search, href: `https://test.local${pathname}${search}` },
    matchMedia: () => ({ matches: false }),
    createSmoothProgress: () => ({ set() {}, complete: async () => {} }),
    fetch: async (url, options) => {
      calls.push({ url, options });
      return response({ success: status === 200, photos, error: "Login required." }, status);
    },
    setTimeout: callback => { queueMicrotask(callback); return 1; },
    clearTimeout() {},
    Image: class { set src(value) { this.url = value; if (this.onload) queueMicrotask(this.onload); } }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(script("album.js"), sandbox);
  await settle();
  return { ...dom, calls };
}

test("canonical, trailing-slash and query birthday URLs all use the protected API", async () => {
  const routes = JSON.parse(fs.readFileSync(path.join(root, "staticwebapp.config.json"), "utf8")).routes;
  assert.equal(routes.find(route => route.route === "/4-month-birthday").rewrite, "/album.html");
  assert.equal(new Set(routes.map(route => route.route.replace(/\/$/, ""))).size, routes.length);
  for (const [pathname, search] of [
    ["/4-month-birthday", ""], ["/4-month-birthday/", ""], ["/album.html", "?album=4-month-birthday"]
  ]) {
    const f = await loadAlbum(pathname, search);
    assert.equal(f.calls[0].url, "/api/journey/birthday-photos");
    assert.equal(f.calls[0].options.cache, "no-store");
    assert.equal(f.nodes.get("album-title").textContent, "Four Months of You");
    assert.equal(f.nodes.get("album-empty").hidden, false);
  }
});

test("birthday gallery and lightbox display private image URLs and literal captions", async () => {
  const url = "/api/journey/birthday-photo?name=private-image.jpg";
  const f = await loadAlbum("/4-month-birthday", "", [{
    album: "4-month-birthday", url, caption: "<script>not html</script>"
  }]);
  const button = f.nodes.get("album-gallery").children[0].children[0];
  assert.equal(button.children[0].src, url);
  await button.events.click();
  const lightbox = f.nodes.get("album-lightbox");
  assert.equal(lightbox.hidden, false);
  assert.equal(lightbox.querySelector(".album-lightbox__media").children[0].src, url);
  assert.equal(lightbox.querySelector(".album-lightbox__caption").textContent, "<script>not html</script>");
});

test("curated hero and portrait images do not rearrange the chronological gallery", async () => {
  const f = await loadAlbum("/4-month-birthday", "", [
    { album: "4-month-birthday", url: "/first.webp", type: "image" },
    { album: "4-month-birthday", url: "/portrait.webp", type: "image", portrait: true },
    { album: "4-month-birthday", url: "/hero.webp", type: "image", hero: true }
  ]);
  assert.equal(f.nodes.get("album-hero").properties["--album-hero-image"], 'url("/hero.webp")');
  assert.equal(f.nodes.get("birthday-hero-photo").src, "/portrait.webp");
  assert.equal(f.nodes.get("album-gallery").children[0].children[0].children[0].src, "/first.webp");
});

test("failed birthday requests show an error instead of reporting an empty album", async () => {
  const f = await loadAlbum("/4-month-birthday", "", [], 401);
  assert.equal(f.nodes.get("album-empty").hidden, false);
  assert.equal(f.nodes.get("album-empty").textContent, "Login required.");
  assert.equal(f.nodes.get("album-gallery").children.length, 0);
});

test("first Christmas page is a separate, login-free page with full-size downloads", async () => {
  const routes = JSON.parse(fs.readFileSync(path.join(root, "staticwebapp.config.json"), "utf8")).routes;
  assert.equal(routes.find(route => route.route === "/first-christmas").rewrite, "/firstchristmas.html");
  const html = fs.readFileSync(path.join(root, "firstchristmas.html"), "utf8");
  assert.doesNotMatch(html, /site-access\.js/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "index.html"), "utf8"), /first-christmas/);

  const dom = documentFixture([], true);
  const fetched = [];
  const sandbox = {
    document: dom.document,
    navigator: {},
    location: { href: "https://test.local/first-christmas" },
    fetch: async url => { fetched.push(url); return { ok: true, blob: async () => "bytes" }; },
    URL: { createObjectURL: () => "blob:saved", revokeObjectURL() {} },
    setTimeout() {},
    FIRST_CHRISTMAS_MEDIA: {
      zip: "/all.zip",
      photos: [
        { thumb: "/t1.webp", url: "/v1.webp", download: "/d1.jpg", fileName: "A-001.jpg" },
        { thumb: "/t2.webp", url: "/v2.webp", download: "/d2.jpg", fileName: "A-002.jpg" },
        { type: "video", thumb: "/p3.webp", url: "/c3.mp4", download: "/c3.mp4", fileName: "A-003.mp4" }
      ]
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(script("firstchristmas.js"), sandbox);

  const items = dom.nodes.get("xmas-gallery").children[0].children;
  assert.equal(items.length, 3);
  assert.equal(items[1].children[0].src, "/t2.webp");
  assert.equal(items[2].children[1].textContent, "▶ Video");
  assert.equal(dom.nodes.get("xmas-download-all").href, "/all.zip");
  assert.equal(dom.nodes.get("xmas-download-all").hidden, false);

  items[1].events.click();
  const lightbox = dom.nodes.get("xmas-lightbox");
  assert.equal(lightbox.hidden, false);
  assert.equal(lightbox.querySelector(".xmas-lightbox__image").src, "/v2.webp");
  const download = lightbox.querySelector(".xmas-lightbox__download");
  assert.equal(download.href, "/d2.jpg");
  assert.equal(download.download, "A-002.jpg");

  const created = [];
  dom.document.createElement = () => { const element = new Element(); element.click = () => { element.clicked = true; }; created.push(element); return element; };
  let prevented = false;
  await download.events.click({ preventDefault: () => { prevented = true; } });
  await settle();
  assert.equal(prevented, true);
  assert.deepEqual(fetched, ["/d2.jpg"]);
  const saver = created.find(element => element.href === "blob:saved");
  assert.equal(saver.download, "A-002.jpg");
  assert.equal(saver.clicked, true);

  items[2].events.click();
  const video = lightbox.querySelector(".xmas-lightbox__video");
  assert.equal(video.src, "/c3.mp4");
  assert.equal(video.hidden, false);
  assert.equal(lightbox.querySelector(".xmas-lightbox__image").hidden, true);
  assert.equal(download.textContent, "Download video");
  lightbox.querySelector(".xmas-lightbox__close").events.click();
  assert.equal(video.paused, true);
  assert.equal(video.src, undefined);
});

test("existing album URLs continue to use the original photos API", async () => {
  const f = await loadAlbum("/wedding-usa");
  assert.equal(f.calls[0].url, "/api/journey/photos?album=wedding-usa");
  assert.equal(f.nodes.get("album-title").textContent, "We Said Yes");
});

test("the page access gate redirects unauthenticated birthday visitors to login", async () => {
  const dom = documentFixture([]);
  let redirect;
  const sandbox = {
    document: dom.document,
    location: {
      pathname: "/4-month-birthday", search: "", hash: "#gallery",
      replace: url => { redirect = url; }
    },
    fetch: async () => response({}, 401)
  };
  sandbox.window = sandbox;
  vm.runInNewContext(script("site-access.js"), sandbox);
  await settle();
  assert.equal(redirect, "/access?return=%2F4-month-birthday%23gallery");
});

async function loadAdmin() {
  const dom = documentFixture([
    "birthday-files", "birthday-upload-form", "birthday-upload-status", "birthday-photos",
    "birthday-caption", "birthday-upload-submit", "2fa-badge", "2fa-setup-section",
    "2fa-disable-section", "totp-code-group"
  ]);
  const state = { calls: [], uploaded: [], saved: [], failNextUpload: false, failMetadata: false };
  const sandbox = {
    document: dom.document,
    location: {},
    localStorage: { getItem: () => "valid-admin", clear() {} },
    console,
    confirm: () => true,
    fetch: async (url, options = {}) => {
      state.calls.push({ url, options });
      if (url.startsWith("https://private.test/")) {
        if (state.failNextUpload) {
          state.failNextUpload = false;
          return response({}, 503);
        }
        state.uploaded.push(options.body.name);
        return response({});
      }
      if (url === "/api/journey/upload-url") {
        assert.equal(options.headers.Authorization, "Bearer valid-admin");
        const body = JSON.parse(options.body);
        assert.equal(body.album, "4-month-birthday");
        return response({ success: true, uploadUrl: "https://private.test/upload", blobName: body.fileName });
      }
      if (url === "/api/journey/birthday-photos" && options.method === "POST") {
        assert.equal(options.headers.Authorization, "Bearer valid-admin");
        if (state.failMetadata) {
          state.failMetadata = false;
          return response({ success: false, error: "Save failed." }, 500);
        }
        state.saved.push(JSON.parse(options.body));
        return response({ success: true });
      }
      if (url === "/api/journey/birthday-photos") {
        return response({ success: true, photos: [] });
      }
      return response({ success: true, items: [], events: [], settings: {} });
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(script("admin.js"), sandbox);
  await settle();
  const select = files => {
    dom.nodes.get("birthday-files").files = files;
    dom.nodes.get("birthday-files").events.change();
  };
  const submit = () => dom.nodes.get("birthday-upload-form").events.submit({ preventDefault() {} });
  return { ...dom, state, select, submit };
}

const file = (name, type = "image/jpeg", size = 100) => ({ name, type, size });

test("Admin uploads a batch in natural filename order with captions and no public photo writes", async () => {
  const f = await loadAdmin();
  f.select([file("photo10.jpg"), file("photo2.jpg"), file("photo1.jpg")]);
  f.nodes.get("birthday-caption").value = " Birthday smiles ";
  await f.submit();
  assert.deepEqual(f.state.uploaded, ["photo1.jpg", "photo2.jpg", "photo10.jpg"]);
  assert.equal(f.state.saved.length, 3);
  assert.equal(f.state.saved[0].caption, "Birthday smiles");
  assert.equal(f.nodes.get("birthday-upload-form").wasReset, true);
  assert.match(f.nodes.get("birthday-upload-status").textContent, /3 birthday photos uploaded privately/);
  assert.equal(f.nodes.get("birthday-upload-submit").disabled, false);
  assert.equal(f.state.calls.some(call => call.url === "/api/journey/photos" && call.options.method === "POST"), false);
});

test("Admin rejects empty, unsupported and over-limit images before uploading", async () => {
  const f = await loadAdmin();
  for (const bad of [file("large.jpg", "image/jpeg", 30 * 1024 * 1024 + 1), file("empty.jpg", "image/jpeg", 0), file("photo.heic", "image/heic")]) {
    f.select([bad]);
    await f.submit();
    assert.match(f.nodes.get("birthday-upload-status").textContent, /up to 30 MB/);
  }
  assert.equal(f.state.uploaded.length, 0);
  assert.equal(f.state.calls.some(call => call.url === "/api/journey/upload-url"), false);
});

test("Admin retries only the unsaved files after a partial batch failure", async () => {
  const f = await loadAdmin();
  f.select([file("photo1.jpg"), file("photo2.jpg")]);
  const originalPush = f.state.saved.push.bind(f.state.saved);
  f.state.saved.push = record => {
    originalPush(record);
    if (f.state.saved.length === 1) f.state.failNextUpload = true;
  };
  await f.submit();
  assert.equal(f.state.saved.length, 1);
  assert.match(f.nodes.get("birthday-upload-status").textContent, /1 of 2 uploaded.*remaining 1/);
  assert.equal(f.nodes.get("birthday-files").disabled, false);
  await f.submit();
  assert.deepEqual(f.state.uploaded, ["photo1.jpg", "photo2.jpg"]);
  assert.equal(f.state.saved.length, 2);
});

test("a metadata failure is reported and the file remains available to retry", async () => {
  const f = await loadAdmin();
  f.select([file("photo.jpg")]);
  f.state.failMetadata = true;
  await f.submit();
  assert.match(f.nodes.get("birthday-upload-status").textContent, /0 of 1 uploaded.*Save failed.*remaining 1/);
  assert.equal(f.nodes.get("birthday-upload-form").wasReset, undefined);
  await f.submit();
  assert.equal(f.state.saved.length, 1);
  assert.match(f.nodes.get("birthday-upload-status").textContent, /1 birthday photo uploaded privately/);
});

test("Admin accepts supported video clips over the photo size limit", async () => {
  const f = await loadAdmin();
  f.select([file("clip.mp4", "video/mp4", 31 * 1024 * 1024)]);
  await f.submit();
  assert.deepEqual(f.state.uploaded, ["clip.mp4"]);
  f.select([file("too-large.mp4", "video/mp4", 128 * 1024 * 1024 + 1)]);
  await f.submit();
  assert.match(f.nodes.get("birthday-upload-status").textContent, /video up to 128 MB/);
  assert.equal(f.state.uploaded.length, 1);
});
