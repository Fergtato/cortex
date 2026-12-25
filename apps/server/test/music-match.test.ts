import assert from "node:assert/strict";
import { test } from "node:test";
import { findTitle, normName } from "../../../modules/music/shared/types";

// Matching names between Deezer, MusicBrainz and Lidarr. A wrong match downloads the wrong record.
const list = (...xs: string[]) =>
  xs.map((x) => {
    const [title, type = "Album", extra] = x.split("|");
    return { title, type, secondaryTypes: extra ? [extra] : [] };
  });
const pick = (from: string[], title: string, type?: string) => {
  const r = findTitle(list(...from), title, type);
  return r ? [r.title, r.type, ...r.secondaryTypes].join("|") : null;
};

test("a shared beginning isn't a match", () => {
  assert.equal(pick(["Kid A"], "KID A MNESIA"), null);
  assert.equal(pick(["KID A MNESIA"], "Kid A"), null);
  assert.equal(pick(["Kid A", "KID A MNESIA|Album|Compilation"], "Kid A Mnesia"), "KID A MNESIA|Album|Compilation");
});

test("every script counts", () => {
  assert.equal(pick(["無罪モラトリアム", "勝訴ストリップ"], "勝訴ストリップ"), "勝訴ストリップ|Album");
  assert.equal(pick(["無罪モラトリアム"], "勝訴ストリップ"), null);
  assert.notEqual(normName("椎名林檎"), normName("宇多田ヒカル"));
  assert.notEqual(normName("Кино"), "");
  assert.notEqual(normName("バス"), normName("パス"), "marks that change the letter are kept");
  assert.notEqual(normName("की"), normName("का"));
  assert.notEqual(normName("()"), "");
});

test("editions of the same record match", () => {
  assert.equal(pick(["Rumours"], "Rumours (Super Deluxe)"), "Rumours|Album");
  assert.equal(pick(["Abbey Road"], "Abbey Road Deluxe Edition"), "Abbey Road|Album");
  assert.equal(pick(["Nevermind"], "Nevermind [30th Anniversary Edition]"), "Nevermind|Album");
});

test("brackets that name a different record are kept", () => {
  assert.equal(pick(["Weezer (Blue Album)", "Weezer (Green Album)"], "Weezer (Green Album)"), "Weezer (Green Album)|Album");
  assert.equal(pick(["In Rainbows (Disk 2)", "In Rainbows"], "In Rainbows"), "In Rainbows|Album");
  assert.equal(pick(["Fearless"], "Fearless (Taylor's Version)"), null);
  assert.equal(pick(["Fearless", "Fearless (Taylor's Version)"], "Fearless (Taylor's Version)"), "Fearless (Taylor's Version)|Album");
});

test("the plain release of the right kind wins", () => {
  assert.equal(pick(["OK Computer|Album|Live", "OK Computer"], "OK Computer", "album"), "OK Computer|Album");
  assert.equal(pick(["Creep|Single", "Creep|EP"], "Creep", "ep"), "Creep|EP");
  assert.equal(pick(["Queen", "Queen|Album|Compilation"], "Queen", "compile"), "Queen|Album|Compilation");
});

test("Latin names still match loosely", () => {
  assert.equal(normName("Sigur Rós"), "sigur ros");
  assert.equal(normName("The Beatles"), "beatles");
  assert.equal(normName("Simon & Garfunkel"), normName("Simon and Garfunkel"));
});
