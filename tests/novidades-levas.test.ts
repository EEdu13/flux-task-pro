import assert from "node:assert/strict";
import test from "node:test";
import {
  VERSAO_DA_ESTRUTURA,
  VERSAO_DA_RETROSPECTIVA,
  VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA,
  VERSAO_DO_GANTT,
  estruturaJaVista,
  haLevaParaVer,
  levasDaJanela,
  levasPendentes,
  versaoAoFechar,
} from "../src/lib/novidades-levas.ts";

test("quem nunca viu nada vê todas as levas que cabem", () => {
  assert.deepEqual(levasDaJanela(null, true), {
    gantt: true,
    estrutura: true,
    retrospectiva: true,
  });
  assert.deepEqual(levasDaJanela(null, false), {
    gantt: true,
    estrutura: false,
    retrospectiva: true,
  });
});

test("quem viu o Gantt ou a estrutura vê só a retrospectiva (e a estrutura, se faltar)", () => {
  assert.deepEqual(levasDaJanela(VERSAO_DO_GANTT, false), {
    gantt: false,
    estrutura: false,
    retrospectiva: true,
  });
  assert.deepEqual(levasDaJanela(VERSAO_DO_GANTT, true), {
    gantt: false,
    estrutura: true,
    retrospectiva: true,
  });
  assert.deepEqual(levasDaJanela(VERSAO_DA_ESTRUTURA, true), {
    gantt: false,
    estrutura: false,
    retrospectiva: true,
  });
});

test("quem viu a retrospectiva não vê mais nada, salvo a estrutura que ainda não viu", () => {
  assert.equal(haLevaParaVer(levasDaJanela(VERSAO_DA_RETROSPECTIVA, true)), false);
  assert.equal(haLevaParaVer(levasDaJanela(VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA, false)), false);
  assert.deepEqual(levasDaJanela(VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA, true), {
    gantt: false,
    estrutura: true,
    retrospectiva: false,
  });
});

test("fechar a leva não faz a estrutura já vista voltar", () => {
  assert.equal(versaoAoFechar(true), VERSAO_DA_RETROSPECTIVA);
  assert.equal(versaoAoFechar(false), VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA);
  assert.equal(
    versaoAoFechar(false, estruturaJaVista(VERSAO_DA_ESTRUTURA, null)),
    VERSAO_DA_RETROSPECTIVA,
  );
  assert.equal(
    versaoAoFechar(false, estruturaJaVista(null, VERSAO_DA_ESTRUTURA)),
    VERSAO_DA_RETROSPECTIVA,
  );
  assert.equal(
    versaoAoFechar(false, estruturaJaVista(VERSAO_DO_GANTT, null)),
    VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA,
  );
});

test("vale como visto o que qualquer das duas fontes diz", () => {
  assert.equal(haLevaParaVer(levasPendentes(VERSAO_DA_RETROSPECTIVA, null, true)), false);
  assert.equal(
    haLevaParaVer(levasPendentes(null, VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA, false)),
    false,
  );
});
