import assert from "node:assert/strict";
import { test } from "node:test";
import { teamsAppUrl, teamsChatUrl, teamsPeople, involvedPeople, mailOf, MAX_INVOLVED } from "./teams-link.ts";

test("開對話的網址：信箱與訊息都編碼（中文、換行、& 都不會斷掉）", () => {
  const url = teamsChatUrl(
    "datong@contoso.test",
    "User Story 4218「效能 & 速度」已完成。\nhttps://ado.test/c/產品/_workitems/edit/4218",
  );
  assert.ok(
    url.startsWith(
      "https://teams.microsoft.com/l/chat/0/0?users=datong%40contoso.test&message=",
    ),
  );
  const msg = new URL(url).searchParams.get("message");
  assert.equal(
    msg,
    "User Story 4218「效能 & 速度」已完成。\nhttps://ado.test/c/產品/_workitems/edit/4218",
  );
});

test("每次的網址都不一樣（Teams 按第二次也會再帶入訊息）", () => {
  const a = new URL(teamsChatUrl("datong@contoso.test", "訊息", "a1"));
  const b = new URL(teamsChatUrl("datong@contoso.test", "訊息", "b2"));
  assert.notEqual(a.href, b.href);
  assert.equal(a.searchParams.get("message"), "訊息");
  assert.equal(a.searchParams.get("n"), "a1");
  assert.ok(new URL(teamsChatUrl("datong@contoso.test", "訊息")).searchParams.get("n"));
});

test("直接開 App 的 msteams: 網址：和網頁版的參數一樣", () => {
  const app = teamsAppUrl("datong@contoso.test", "訊息 & 連結", "a1");
  const web = teamsChatUrl("datong@contoso.test", "訊息 & 連結", "a1");
  assert.ok(app.startsWith("msteams:/l/chat/0/0?"));
  assert.equal(app.split("?")[1], web.split("?")[1]);
  // 訊息由 oMarker 自動貼上時不帶 message（免得 Teams 有帶入又貼一次）。
  assert.equal(new URL(teamsAppUrl("datong@contoso.test", "", "a1").replace("msteams:", "https://x.test")).searchParams.has("message"), false);
});

test("可以通知的人：建立者、指派的人；同一個人只列一次，自己不列", () => {
  assert.deepEqual(
    teamsPeople({ createdBy: "李大同", assignedTo: "王小明" }, "王小明"),
    [{ name: "李大同", roles: ["created"] }],
  );
  assert.deepEqual(
    teamsPeople({ createdBy: "李大同", assignedTo: "李大同" }, "王小明"),
    [{ name: "李大同", roles: ["created", "assigned"] }],
  );
  assert.deepEqual(
    teamsPeople({ createdBy: "李大同", assignedTo: "陳美玲" }, "王小明"),
    [
      { name: "李大同", roles: ["created"] },
      { name: "陳美玲", roles: ["assigned"] },
    ],
  );
  assert.deepEqual(
    teamsPeople({ createdBy: "王小明", assignedTo: null }, "王小明"),
    [],
  );
  assert.deepEqual(teamsPeople({}, ""), []);
});

test("留言與修改紀錄裡的人：自己、已經列過的不列；同一個人只列一次；最多列幾位", () => {
  const d = { comments: [{ author: "張志豪" }, { author: "王小明" }, { author: "李大同" }, { author: " 張志豪 " }] };
  assert.deepEqual(involvedPeople(d, ["林雅婷", "張志豪", "王小明", "李大同", ""], "王小明", ["李大同"]), [
    { name: "張志豪", roles: ["commented", "changed"] },
    { name: "林雅婷", roles: ["changed"] },
  ]);
  assert.deepEqual(involvedPeople({}, [], "王小明", []), []);
  const many = Array.from({ length: 20 }, (_, i) => `同事${i}`);
  assert.equal(involvedPeople({}, many, "王小明", []).length, MAX_INVOLVED);
});

test("帳號本身是信箱時直接用；網域\\帳號、只有名字的不是", () => {
  assert.equal(mailOf(" datong@contoso.test "), "datong@contoso.test");
  assert.equal(mailOf("contoso\\datong"), null);
  assert.equal(mailOf("李大同"), null);
  assert.equal(mailOf(""), null);
});
