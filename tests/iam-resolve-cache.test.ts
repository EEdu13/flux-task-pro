import assert from "node:assert/strict";
import test from "node:test";
import { criarCacheDeSessao, jwtAindaNoPrazo } from "../src/integrations/iam/resolve-cache.ts";

class Recusa extends Error {}
const espera = () => new Promise((r) => setTimeout(r, 0));

function montar(buscar: (t: string) => Promise<number>, avisos: unknown[] = []) {
  let relogio = 0;
  const cache = criarCacheDeSessao<number>(buscar, {
    frescoMs: 60_000,
    velhoMaxMs: 15 * 60_000,
    maxEntradas: 3,
    ehRecusa: (e) => e instanceof Recusa,
    aoFalharEmSegundoPlano: (e) => avisos.push(e),
    agora: () => relogio,
  });
  return { cache, avancar: (ms: number) => (relogio += ms) };
}

test("resposta fresca não chama a IAM de novo", async () => {
  let chamadas = 0;
  const { cache, avancar } = montar(async () => ++chamadas);
  assert.equal(await cache.obter("t"), 1);
  avancar(59_000);
  assert.equal(await cache.obter("t"), 1);
  assert.equal(chamadas, 1);
});

test("IAM fora: resposta velha continua valendo e o aviso é dado", async () => {
  let fora = false;
  const avisos: unknown[] = [];
  const { cache, avancar } = montar(async () => {
    if (fora) throw new Error("indisponível");
    return 7;
  }, avisos);
  await cache.obter("t");
  fora = true;
  avancar(5 * 60_000);
  assert.equal(await cache.obter("t"), 7);
  await espera();
  assert.equal(avisos.length, 1);
});

test("resposta mais velha que o limite espera a IAM (e falha se ela estiver fora)", async () => {
  let fora = false;
  const { cache, avancar } = montar(async () => {
    if (fora) throw new Error("indisponível");
    return 7;
  });
  await cache.obter("t");
  fora = true;
  avancar(16 * 60_000);
  await assert.rejects(cache.obter("t"), /indisponível/);
});

test("IAM recusa na reconferência: o pedido seguinte já é barrado", async () => {
  let revogado = false;
  const { cache, avancar } = montar(async () => {
    if (revogado) throw new Recusa("401");
    return 7;
  });
  await cache.obter("t");
  revogado = true;
  avancar(2 * 60_000);
  assert.equal(await cache.obter("t"), 7); // este ainda passa (devolvido na hora)
  await espera();
  await assert.rejects(cache.obter("t"), Recusa);
});

test("pedidos simultâneos do mesmo token viram uma chamada só", async () => {
  let chamadas = 0;
  let soltar!: (n: number) => void;
  const { cache } = montar(() => {
    chamadas++;
    return new Promise<number>((r) => (soltar = r));
  });
  const ps = [cache.obter("t"), cache.obter("t"), cache.obter("t")];
  soltar(9);
  assert.deepEqual(await Promise.all(ps), [9, 9, 9]);
  assert.equal(chamadas, 1);
});

test("teto de entradas tira as mais antigas", async () => {
  const { cache } = montar(async (t) => t.length);
  for (const t of ["a", "bb", "ccc", "dddd"]) await cache.obter(t);
  assert.equal(cache.tamanho(), 3);
  assert.equal(cache.idadeMs("a"), 0);
});

test("token com exp vencido não usa resposta velha", () => {
  const jwt = (exp: number) => `x.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.y`;
  assert.equal(jwtAindaNoPrazo(jwt(100), 99_000), true);
  assert.equal(jwtAindaNoPrazo(jwt(100), 101_000), false);
  assert.equal(jwtAindaNoPrazo("lixo"), true);
});
