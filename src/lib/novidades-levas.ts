/**
 * Quais levas da janela "O que mudou" a pessoa ainda precisa ver (26/11/2026, quando a leva da
 * estrutura entrou depois da do Gantt). Puro, sem imports: dá para testar com `node --test`.
 *
 * Cada leva tem a sua versão, e o "já vi" guardado é UMA só: a última versão que a pessoa fechou.
 * - `VERSAO_DA_ESTRUTURA`: viu a do Gantt e a da estrutura;
 * - `VERSAO_DO_GANTT`: viu a do Gantt (e a da estrutura não, porque não tinha estrutura para ver);
 * - qualquer outro valor, ou nenhum: não viu nenhuma das duas.
 *
 * A leva da estrutura é só para quem tem equipe para enviar. Quem não tem não a vê nem a perde: se
 * um dia ganhar uma equipe, ela chega nessa hora. A do Gantt é para todos, inclusive quem ficou
 * fora do sistema desde 19/11/2026 e nunca a viu.
 */
export const VERSAO_DO_GANTT = "2026-11-18-gantt";
export const VERSAO_DA_ESTRUTURA = "2026-11-26-estrutura";
/**
 * A leva da Retrospectiva do ano (02/12/2026), para TODOS. São duas versões porque o "já vi" é um
 * só: a "com estrutura" diz que viu tudo; a "sem estrutura" diz que viu o Gantt e a retrospectiva,
 * e a leva da estrutura ainda pode chegar se a pessoa um dia ganhar uma equipe.
 */
export const VERSAO_DA_RETROSPECTIVA = "2026-12-02-retrospectiva";
export const VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA = "2026-12-02-retrospectiva-sem-estrutura";

export interface LevasDaJanela {
  gantt: boolean;
  estrutura: boolean;
  retrospectiva: boolean;
}

export function levasDaJanela(
  visto: string | null | undefined,
  temEstrutura: boolean,
): LevasDaJanela {
  const viuRetroCom = visto === VERSAO_DA_RETROSPECTIVA;
  const viuRetro = viuRetroCom || visto === VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA;
  const viuEstrutura = viuRetroCom || visto === VERSAO_DA_ESTRUTURA;
  const viuGantt = viuRetro || viuEstrutura || visto === VERSAO_DO_GANTT;
  return { gantt: !viuGantt, estrutura: temEstrutura && !viuEstrutura, retrospectiva: !viuRetro };
}

/**
 * As levas que faltam quando há duas fontes do "já vi": a cópia local (que responde na hora) e o
 * banco (a pessoa pode ter visto em outro computador, ou a gravação no banco pode ter falhado).
 * Vale como visto o que QUALQUER das duas diz que foi visto, como sempre foi.
 */
export function levasPendentes(
  local: string | null | undefined,
  banco: string | null | undefined,
  temEstrutura: boolean,
): LevasDaJanela {
  const a = levasDaJanela(local, temEstrutura);
  const b = levasDaJanela(banco, temEstrutura);
  return {
    gantt: a.gantt && b.gantt,
    estrutura: a.estrutura && b.estrutura,
    retrospectiva: a.retrospectiva && b.retrospectiva,
  };
}

export const haLevaParaVer = (l: LevasDaJanela): boolean =>
  l.gantt || l.estrutura || l.retrospectiva;

/**
 * O que guardar ao fechar a janela. Todo mundo viu até a retrospectiva; a estrutura conta como
 * vista para quem tem equipe agora OU já a tinha visto antes (`estruturaJaVista`, lido das duas
 * fontes do "já vi"), para que fechar esta leva não faça a da estrutura voltar.
 */
export function versaoAoFechar(temEstrutura: boolean, estruturaJaVista = false): string {
  return temEstrutura || estruturaJaVista
    ? VERSAO_DA_RETROSPECTIVA
    : VERSAO_DA_RETROSPECTIVA_SEM_ESTRUTURA;
}

/** Se alguma das duas fontes do "já vi" diz que a leva da estrutura já foi vista. */
export function estruturaJaVista(
  local: string | null | undefined,
  banco: string | null | undefined,
): boolean {
  return !levasPendentes(local, banco, true).estrutura;
}
