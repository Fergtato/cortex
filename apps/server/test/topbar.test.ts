import { test } from "node:test";
import assert from "node:assert/strict";
import { backTarget } from "../../../packages/ui/src/back.ts";

// The phone top bar's back button.

test("start page has no back", () => assert.equal(backTarget([{ label: "Projects" }], true), null));
test("deeper page goes back in history when it can", () => assert.equal(backTarget([{ label: "Projects", to: "/projects" }, { label: "Shed" }], true), "history"));
test("opened directly: back goes to the parent crumb", () => assert.equal(backTarget([{ label: "Projects", to: "/projects" }, { label: "Shed" }], false), "/projects"));
