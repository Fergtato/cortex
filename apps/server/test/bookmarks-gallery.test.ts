import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { instagramPictures, instagramShortcode, parseInstagramEmbed } from "../../../modules/bookmarks/server/instagram";
import { urlKey } from "../../../modules/bookmarks/shared/types";
import { req, signUp, startServer, type TestServer } from "./harness";

// Instagram shows link previewers a square crop of a post's first photo. Its
// public embed page has every photo at full size: the gallery ("sidecar") in
// its data, a single photo in the page's image.

const CDN = "https://scontent-nrt1-1.cdninstagram.com/v/t51/";

/** A made-up embed page in the shape Instagram serves (the data is a JSON string inside a script). */
function embed(media: unknown) {
  const context = JSON.stringify({ gql_data: { shortcode_media: media } });
  return `<html><script>requireLazy(["PolarisEmbedSimple"],function(){})({"isSidecar":true,"contextJSON":${JSON.stringify(context)}});</script></html>`;
}

test("a gallery's photos come from the embed page's data, without its videos", () => {
  const html = embed({
    __typename: "GraphSidecar",
    display_url: `${CDN}one.jpg?x=1`,
    edge_sidecar_to_children: {
      edges: [
        { node: { is_video: false, display_url: `${CDN}one.jpg?x=1`, dimensions: { width: 1080, height: 1350 } } },
        { node: { is_video: true, display_url: `${CDN}clip.jpg`, dimensions: { width: 1080, height: 1920 } } },
        { node: { is_video: false, display_url: `${CDN}two.jpg`, dimensions: { width: 1440, height: 1440 } } },
      ],
    },
  });
  assert.deepEqual(parseInstagramEmbed(html), [`${CDN}one.jpg?x=1`, `${CDN}two.jpg`]);
});

test("a single photo is the page's image, at its largest size", () => {
  const html = `<div class="EmbeddedMedia"><img class="EmbeddedMediaImage" alt="" src="${CDN}a640.jpg" srcset="${CDN}a640.jpg 640w,${CDN}a1080.jpg?y=2&amp;z=3 1080w,${CDN}a750.jpg 750w" /></div><script>({"isSidecar":false,"contextJSON":null})</script>`;
  assert.deepEqual(parseInstagramEmbed(html), [`${CDN}a1080.jpg?y=2&z=3`]);
});

test("only https pictures on Instagram's own hosts", () => {
  const html = embed({
    __typename: "GraphSidecar",
    edge_sidecar_to_children: {
      edges: [
        { node: { is_video: false, display_url: "https://evil.example/one.jpg" } },
        { node: { is_video: false, display_url: "http://scontent.cdninstagram.com/two.jpg" } },
        { node: { is_video: false, display_url: "https://cdninstagram.com.evil.example/three.jpg" } },
        { node: { is_video: false, display_url: "https://scontent-lhr8-1.xx.fbcdn.net/four.jpg" } },
      ],
    },
  });
  assert.deepEqual(parseInstagramEmbed(html), ["https://scontent-lhr8-1.xx.fbcdn.net/four.jpg"]);
  assert.deepEqual(parseInstagramEmbed("<html>Log in</html>"), []);
  assert.deepEqual(parseInstagramEmbed(`<script>({"contextJSON":"{not json"})</script>`), []);
});

test("posts have a shortcode, other Instagram pages don't", () => {
  assert.equal(instagramShortcode("https://www.instagram.com/p/Dg-5VsMjdPp/?igsh=abc"), "Dg-5VsMjdPp");
  assert.equal(instagramShortcode("https://instagram.com/someone/p/Ab_c-1/"), "Ab_c-1");
  assert.equal(instagramShortcode("https://www.instagram.com/reel/Ab_c-1/"), null);
  assert.equal(instagramShortcode("https://www.instagram.com/someone/"), null);
  assert.equal(instagramShortcode("https://example.com/p/Ab_c-1/"), null);
});

test("the embed's first photo is the picture and the rest are the gallery", () => {
  assert.deepEqual(instagramPictures("Abc", [`${CDN}one.jpg`, `${CDN}two.jpg`, `${CDN}three.jpg`], `${CDN}crop.jpg`), {
    imageUrl: `${CDN}one.jpg`,
    gallery: [`${CDN}two.jpg`, `${CDN}three.jpg`],
  });
  assert.deepEqual(instagramPictures("Abc", [`${CDN}one.jpg`], null), { imageUrl: `${CDN}one.jpg` });
});

test("a post whose account turned off embedding gets its first photo at full size, with the preview's crop to fall back on", () => {
  assert.deepEqual(instagramPictures("DhTHEFXiu7C", [], `${CDN}crop.jpg`), {
    imageUrl: "https://www.instagram.com/p/DhTHEFXiu7C/media/?size=l",
    imageFallback: `${CDN}crop.jpg`,
  });
  assert.deepEqual(instagramPictures("DhTHEFXiu7C", [], null), { imageUrl: "https://www.instagram.com/p/DhTHEFXiu7C/media/?size=l" });
});

test("an Instagram link's share extras don't make it a different bookmark", () => {
  const key = "instagram.com/p/DhTHEFXiu7C";
  assert.equal(urlKey("https://www.instagram.com/p/DhTHEFXiu7C/?img_index=16&bqrl=MXJiMWlzZ2ZtcHZ4aQ=="), key);
  assert.equal(urlKey("https://www.instagram.com/p/DhTHEFXiu7C/?igsh=abc123"), key);
  assert.equal(urlKey("https://instagram.com/p/DhTHEFXiu7C"), key);
  // other sites keep their query
  assert.equal(urlKey("https://example.com/item?img_index=2"), "example.com/item?img_index=2");
});

let s: TestServer;
let cookie: string;
before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, "owner@example.test", "owner-pass-123456");
});
after(async () => s.stop());

test("a bookmark keeps its gallery, and a backup brings back only stored or https pictures", async () => {
  const gallery = [
    { image: "cortex-file:abc", ratio: 0.8 },
    { image: "https://scontent.cdninstagram.com/b.jpg", ratio: 1 },
    { image: "javascript:alert(1)", ratio: 1 },
    { image: "cortex-file:def", ratio: "wide" },
  ];
  const data = { items: [{ id: "bm1", url: "https://www.instagram.com/p/Abc/", title: "Post", description: "", kind: "post", site: "Instagram", host: "instagram.com", author: "", note: "", status: "saved", gallery: JSON.stringify(gallery) }] };
  const r = await req(s.base, "POST", "/api/bookmarks/backup", { cookie, body: { mode: "merge", data } });
  assert.equal(r.status, 200, r.text);
  const item = await req(s.base, "GET", "/api/bookmarks/items/bm1", { cookie });
  assert.equal(item.status, 200, item.text);
  assert.deepEqual(item.json.gallery, [
    { image: "cortex-file:abc", ratio: 0.8 },
    { image: "https://scontent.cdninstagram.com/b.jpg", ratio: 1 },
    { image: "cortex-file:def", ratio: null },
  ]);
});
