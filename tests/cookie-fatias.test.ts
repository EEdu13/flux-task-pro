import assert from "node:assert/strict";
import test from "node:test";
import {
  dividirToken,
  juntarToken,
  nomeDaFatia,
  TAMANHO_FATIA,
} from "../src/integrations/iam/cookie-fatias.ts";

const jwt = (n: number) => "a".repeat(n);

function viaCookies(token: string) {
  const potes = new Map<string, string>();
  dividirToken(token).forEach((v, i) => potes.set(nomeDaFatia("fluxo_sessao", i + 1), v));
  return potes;
}

test("token pequeno vai inteiro e cru (sessões antigas seguem valendo)", () => {
  assert.deepEqual(dividirToken("x.y.z"), ["x.y.z"]);
  assert.equal(
    juntarToken("x.y.z", () => undefined),
    "x.y.z",
  );
});

test("token de 10,7 KB vira fatias abaixo de 4 KB e volta igual", () => {
  const t = jwt(10717);
  const potes = viaCookies(t);
  assert.equal(potes.size, 3);
  for (const v of potes.values()) assert.ok(v.length <= TAMANHO_FATIA + 2);
  assert.equal(
    juntarToken(potes.get("fluxo_sessao"), (n) => potes.get(`fluxo_sessao_${n}`)),
    t,
  );
});

test("faltando uma fatia não há sessão", () => {
  const potes = viaCookies(jwt(9000));
  potes.delete("fluxo_sessao_2");
  assert.equal(
    juntarToken(potes.get("fluxo_sessao"), (n) => potes.get(`fluxo_sessao_${n}`)),
    null,
  );
});

test("sem cookie não há sessão; token absurdo é recusado", () => {
  assert.equal(
    juntarToken(undefined, () => undefined),
    null,
  );
  assert.throws(() => dividirToken(jwt(TAMANHO_FATIA * 5)));
});
