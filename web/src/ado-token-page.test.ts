import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenPageUrl } from "./ado-token-page.ts";

const eq = (input: string, base: string | null, account?: string) =>
  assert.equal(tokenPageUrl(input, account), base && `${base}/_usersSettings/tokens`, input);

test("權杖的網頁：集合、專案、儲存庫的網址都找得到集合", () => {
  const c = "https://ado.test/tfs/DefaultCollection";
  eq(c, c);
  eq(` ${c}/ `, c);
  eq(`${c}/Contoso/_git/web?path=/a`, c);
  eq(`${c}/_workitems/edit/12`, c);
  eq("http://tfs/tfs/Main/Contoso", "http://tfs/tfs/Main");
  eq("https://ado.test/Main/Contoso/_wiki/wikis/Contoso.wiki", "https://ado.test/Main");
  eq("https://ado.test/devops/DefaultCollection/Contoso", "https://ado.test/devops/DefaultCollection");
});

test("權杖的網頁：雲端版；帳號不帶過去", () => {
  eq("https://dev.azure.com/contoso/web/_git/web", "https://dev.azure.com/contoso");
  eq("https://me:secret@dev.azure.com/contoso/web/_git/web", "https://dev.azure.com/contoso");
  eq("https://contoso.visualstudio.com/web", "https://contoso.visualstudio.com");
});

test("權杖的網頁：已連線的集合優先；別的伺服器不套用", () => {
  const account = "https://ado.test/apps/tfs2/Main";
  eq(`${account}/Contoso`, account, account);
  eq("https://ado.test/apps/tfs2/Main2", "https://ado.test/apps", account);
  eq("https://other.test/Main", "https://other.test/Main", account);
});

test("權杖的網頁：看不出集合、不是網址時沒有", () => {
  for (const s of ["", "ado.test/tfs", "https://ado.test", "https://ado.test/tfs/", "https://dev.azure.com/", "file:///C:/x", "javascript:alert(1)"]) eq(s, null);
});
