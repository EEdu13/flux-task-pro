import { createServerFn } from "@tanstack/react-start";
import { comSessao, semIdentidade } from "@/integrations/iam/funcao-com-sessao";

/*
 * A "Retrospectiva do ano" (pedido do Eduardo, 02/12/2026: "não quero meu mês, quero o ano
 * inteiro... tipo o Spotify, deixa top"). O ano de cada pessoa no CONECTA, como o Spotify
 * Wrapped: tarefas, prazo, mês a mês, horário nobre, top 5 de conversas e de parceiros, reuniões,
 * tempo cronometrado, pack, mural e a posição na empresa.
 *
 * Uma ida ao banco, tudo preso a `eu` (menos a posição na empresa, que conta as conclusões de
 * todos por pessoa — uma agregação só, sem trazer linhas). Nada é gravado.
 *
 * O ano é o de Brasília. O CONECTA começou em setembro de 2026, então a primeira retrospectiva
 * cobre de setembro até hoje; `desde` diz o primeiro dia com alguma atividade da pessoa.
 */

const FUSO_SQL = "N'E. South America Standard Time'";
/** Brasília é UTC−3 o ano inteiro (sem horário de verão desde 2019). */
const BRASILIA_MS = 3 * 3600_000;

export type PessoaDoTop = { nome: string; n: number };
export type TarefaDoAno = {
  titulo: string;
  prioridade: string;
  pontos: number;
  dia: string;
  projeto: string | null;
};
export type TarefaComTempo = { titulo: string; segundos: number };

export type MeuAno = {
  ano: number;
  /** Primeiro dia (yyyy-mm-dd) com atividade da pessoa no ano; null se nenhum. */
  desde: string | null;
  concluidas: number;
  comPrazo: number;
  noPrazo: number;
  /** Conclusões por dia (dia de Brasília). */
  dias: { dia: string; concluidas: number }[];
  /** Conclusões por hora do clique (0–23, Brasília). */
  porHora: number[];
  primeira: { dia: string; titulo: string } | null;
  ultima: { dia: string; titulo: string } | null;
  /** Média de horas entre criar e concluir (sem rotina); null se não há base. */
  horasParaConcluir: number | null;
  /** Das tarefas que a pessoa criou para outras, quantas já foram concluídas. */
  delegadasConcluidas: number;
  segundos: number;
  diasCronometrados: number;
  diasDePack: number;
  packsFechados: number;
  maiorSequenciaDePack: number;
  agradecimentosRecebidos: number | null;
  agradecimentosDados: number | null;
  reacoesRecebidas: number | null;
  mensagensEnviadas: number;
  topConversas: PessoaDoTop[];
  topParceiros: PessoaDoTop[];
  reunioes: number;
  diasAtivos: number;
  /** Soma dos pontos das tarefas concluídas. */
  pontos: number;
  /** Concluídas com prioridade alta ou urgente. */
  altaPrioridade: number;
  /** Soma dos minutos estimados das concluídas (só as que têm estimativa). */
  minutosEstimados: number;
  /** As maiores entregas: fora do pack e não recorrentes, por prioridade e pontos. */
  destaques: TarefaDoAno[];
  /** As tarefas em que mais correu o cronômetro. */
  topTempo: TarefaComTempo[];
  topProjetos: PessoaDoTop[];
  /** Tarefas que a pessoa criou para outras pessoas. */
  delegadas: number;
  comentarios: number;
  minutosEmReuniao: number;
  minutosDeFoco: number;
  /** Posição por tarefas concluídas entre quem concluiu ao menos uma no ano. */
  posicao: number | null;
  totalDePessoas: number;
};

const isoDia = (v: unknown): string =>
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
const num = (v: unknown) => Number(v ?? 0) || 0;
const numOuNulo = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export const meuAno = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((entrada: { ano: number }) => {
      const ano = Number(entrada?.ano);
      if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new Error("Ano inválido.");
      return { ano };
    }),
  )
  .handler(
    comSessao(async (eu, dados: { ano: number }): Promise<MeuAno> => anoComCache(eu, dados)),
  );

/*
 * Guarda o resultado por 10 minutos por (pessoa, ano). A leva de Novidades manda todo mundo para
 * cá no mesmo dia, e reabrir a retrospectiva (voltar, rever) não precisa refazer as consultas.
 */
const DEZ_MINUTOS_MS = 10 * 60_000;
const cache = new Map<string, { em: number; valor: MeuAno }>();
async function anoComCache(eu: number, dados: { ano: number }): Promise<MeuAno> {
  const chave = `${eu}:${dados.ano}`;
  const guardado = cache.get(chave);
  if (guardado && Date.now() - guardado.em < DEZ_MINUTOS_MS) return guardado.valor;
  const valor = await calcularAno(eu, dados);
  if (cache.size > 1000) cache.clear();
  cache.set(chave, { em: Date.now(), valor });
  return valor;
}

async function calcularAno(eu: number, dados: { ano: number }): Promise<MeuAno> {
  const ini = new Date(Date.UTC(dados.ano, 0, 1) + BRASILIA_MS);
  const fim = new Date(Date.UTC(dados.ano + 1, 0, 1) + BRASILIA_MS);

  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const r = await pool
    .request()
    .input("eu", sql.Int, eu)
    .input("ini", sql.DateTimeOffset(3), ini)
    .input("fim", sql.DateTimeOffset(3), fim)
    .input("dia_ini", sql.Date, `${dados.ano}-01-01`)
    .input("dia_fim", sql.Date, `${dados.ano + 1}-01-01`)
    .query(
      `SET NOCOUNT ON;
           -- As minhas conclusões do ano, uma vez só (as consultas 1 a 3 leem daqui).
           -- Dia = data REAL de conclusão; no prazo = até o DIA do prazo (regra do app).
           DECLARE @c TABLE (dia DATE, hora TINYINT, com_prazo BIT, no_prazo BIT, titulo NVARCHAR(400), em DATETIMEOFFSET(3),
                             prioridade NVARCHAR(20), pontos INT, minutos INT, rotina BIT, projeto_id NVARCHAR(100),
                             criada DATETIMEOFFSET(3));
           INSERT INTO @c
           SELECT c.dia, DATEPART(HOUR, t.concluida_em AT TIME ZONE ${FUSO_SQL}),
                  CASE WHEN t.prazo IS NOT NULL THEN 1 ELSE 0 END,
                  CASE WHEN t.prazo IS NOT NULL AND c.dia <= CAST(t.prazo AT TIME ZONE ${FUSO_SQL} AS DATE) THEN 1 ELSE 0 END,
                  LEFT(t.titulo, 400), t.concluida_em,
                  t.prioridade, COALESCE(t.pontos, 0), t.minutos_estimados,
                  CASE WHEN COALESCE(t.recorrente, 0) = 1 OR COALESCE(t.no_pack, 0) = 1 THEN 1 ELSE 0 END,
                  CAST(t.projeto_id AS NVARCHAR(100)), t.criada_em
             FROM gestor.tarefas t
            CROSS APPLY (SELECT COALESCE(t.data_real_de_conclusao,
                                 CAST(t.concluida_em AT TIME ZONE ${FUSO_SQL} AS DATE)) AS dia) c
            WHERE t.responsavel_id = @eu AND t.situacao = 'concluida'
              AND t.concluida_em >= @ini
              AND c.dia >= @dia_ini AND c.dia < @dia_fim;

           -- 1) Por dia.
           SELECT dia, COUNT(*) n, SUM(CAST(com_prazo AS INT)) com_prazo, SUM(CAST(no_prazo AS INT)) no_prazo
             FROM @c GROUP BY dia;
           -- 2) Por hora do clique.
           SELECT hora, COUNT(*) n FROM @c GROUP BY hora;
           -- 3) A primeira do ano.
           SELECT TOP 1 dia, titulo FROM @c ORDER BY dia, em;

           -- 4) Tempo cronometrado.
           SELECT COALESCE(SUM(CAST(s.segundos AS BIGINT)), 0) AS segundos,
                  COUNT(DISTINCT CAST(s.iniciou_em AT TIME ZONE ${FUSO_SQL} AS DATE)) AS dias
             FROM gestor.sessoes_de_tempo s
            WHERE s.pessoa_id = @eu AND s.iniciou_em >= @ini AND s.iniciou_em < @fim;

           -- 5) O pack de cada dia (mesma regra do Wrapped do mês e do mural).
           SELECT d.dia, COUNT(*) AS total,
                  SUM(CASE WHEN t.situacao = 'concluida'
                            AND COALESCE(t.data_real_de_conclusao,
                                         CAST(t.concluida_em AT TIME ZONE ${FUSO_SQL} AS DATE)) <= d.dia
                           THEN 1 ELSE 0 END) AS feitas
             FROM gestor.tarefas t
            CROSS APPLY (SELECT CAST(t.prazo AT TIME ZONE ${FUSO_SQL} AS DATE) AS dia) d
            WHERE t.responsavel_id = @eu AND t.no_pack = 1
              AND t.prazo >= @ini AND t.prazo < @fim
              AND d.dia < CAST(SYSDATETIMEOFFSET() AT TIME ZONE ${FUSO_SQL} AS DATE)
              AND NOT (t.arquivada_em IS NOT NULL AND t.situacao <> 'concluida')
            GROUP BY d.dia;

           -- 6) Mural: agradecimentos recebidos e dados, reações nos meus posts.
           IF OBJECT_ID(N'gestor.mural_posts') IS NOT NULL
              AND OBJECT_ID(N'gestor.mural_homenageados') IS NOT NULL
              AND OBJECT_ID(N'gestor.mural_reacoes') IS NOT NULL
             SELECT (SELECT COUNT(DISTINCT p.id)
                       FROM gestor.mural_posts p
                       JOIN gestor.mural_homenageados h ON h.post_id = p.id
                      WHERE h.pessoa_id = @eu AND p.tipo = N'elogio' AND p.excluido_em IS NULL
                        AND p.criado_em >= @ini AND p.criado_em < @fim) AS recebidos,
                    (SELECT COUNT(*)
                       FROM gestor.mural_posts p
                      WHERE p.autor_id = @eu AND p.tipo = N'elogio' AND p.excluido_em IS NULL
                        AND p.criado_em >= @ini AND p.criado_em < @fim) AS dados,
                    (SELECT COUNT(*)
                       FROM gestor.mural_reacoes r
                       JOIN gestor.mural_posts p ON p.id = r.post_id
                      WHERE p.autor_id = @eu AND r.pessoa_id <> @eu AND p.excluido_em IS NULL
                        AND r.em >= @ini AND r.em < @fim) AS reacoes;
           ELSE
             SELECT CAST(NULL AS INT) AS recebidos, CAST(NULL AS INT) AS dados, CAST(NULL AS INT) AS reacoes;

           -- 7) Chat: quantas mandei e com quem mais conversei (as duas direções).
           SELECT COUNT(*) AS enviadas FROM gestor.mensagens
            WHERE de_pessoa_id = @eu AND em >= @ini AND em < @fim;
           SELECT TOP 5 p.nome, COUNT(*) AS n
             FROM (SELECT CASE WHEN m.de_pessoa_id = @eu THEN m.para_pessoa_id ELSE m.de_pessoa_id END AS outro
                     FROM gestor.mensagens m
                    WHERE (m.de_pessoa_id = @eu OR m.para_pessoa_id = @eu)
                      AND m.em >= @ini AND m.em < @fim) x
             JOIN gestor.perfis p ON p.pessoa_id = x.outro
            WHERE x.outro <> @eu AND p.nome IS NOT NULL
            GROUP BY x.outro, p.nome
            ORDER BY n DESC, p.nome;

           -- 8) Parceiros de tarefa: quem me passou tarefa e a quem eu passei.
           SELECT TOP 5 p.nome, COUNT(*) AS n
             FROM (SELECT CASE WHEN t.responsavel_id = @eu THEN t.criado_por ELSE t.responsavel_id END AS outro
                     FROM gestor.tarefas t
                    WHERE ((t.responsavel_id = @eu AND t.criado_por <> @eu)
                        OR (t.criado_por = @eu AND t.responsavel_id <> @eu))
                      AND t.criada_em >= @ini AND t.criada_em < @fim
                      AND NOT (t.arquivada_em IS NOT NULL AND t.situacao <> 'concluida')) x
             JOIN gestor.perfis p ON p.pessoa_id = x.outro
            WHERE p.nome IS NOT NULL
            GROUP BY x.outro, p.nome
            ORDER BY n DESC, p.nome;

           -- 9) Reuniões em que entrei.
           SELECT COUNT(DISTINCT reuniao_id) AS n FROM gestor.reuniao_presencas
            WHERE pessoa_id = @eu AND entrou_em >= @ini AND entrou_em < @fim;

           -- 10) Dias com alguma atividade (concluiu, cronometrou ou mandou mensagem).
           SELECT COUNT(*) AS dias, MIN(dia) AS desde FROM (
             SELECT dia FROM @c
             UNION SELECT CAST(iniciou_em AT TIME ZONE ${FUSO_SQL} AS DATE) FROM gestor.sessoes_de_tempo
                    WHERE pessoa_id = @eu AND iniciou_em >= @ini AND iniciou_em < @fim
             UNION SELECT CAST(em AT TIME ZONE ${FUSO_SQL} AS DATE) FROM gestor.mensagens
                    WHERE de_pessoa_id = @eu AND em >= @ini AND em < @fim) a;

           -- 11) Posição na empresa por tarefas concluídas (o mesmo critério de dia da @c).
           ;WITH porPessoa AS (
             SELECT t.responsavel_id, COUNT(*) AS n FROM gestor.tarefas t
             CROSS APPLY (SELECT COALESCE(t.data_real_de_conclusao,
                                 CAST(t.concluida_em AT TIME ZONE ${FUSO_SQL} AS DATE)) AS dia) c
              WHERE t.situacao = 'concluida' AND t.concluida_em >= @ini
                AND c.dia >= @dia_ini AND c.dia < @dia_fim
              GROUP BY t.responsavel_id)
           SELECT (SELECT COUNT(*) FROM porPessoa) AS total,
                  (SELECT n FROM porPessoa WHERE responsavel_id = @eu) AS meu,
                  (SELECT COUNT(*) FROM porPessoa
                    WHERE n > (SELECT n FROM porPessoa WHERE responsavel_id = @eu)) + 1 AS posicao;

           -- 12) Pontos, prioridade alta e minutos estimados das concluídas.
           SELECT COALESCE(SUM(pontos), 0) AS pontos,
                  SUM(CASE WHEN prioridade IN (N'alta', N'urgente') THEN 1 ELSE 0 END) AS alta,
                  COALESCE(SUM(minutos), 0) AS minutos
             FROM @c;

           -- 13) As maiores entregas (sem rotina: nada de pack nem recorrente).
           SELECT TOP 5 c.titulo, c.prioridade, c.pontos, c.dia, p.nome AS projeto
             FROM @c c
             LEFT JOIN gestor.projetos p ON CAST(p.id AS NVARCHAR(100)) = c.projeto_id
            WHERE c.rotina = 0
            ORDER BY CASE c.prioridade WHEN N'urgente' THEN 0 WHEN N'alta' THEN 1 WHEN N'media' THEN 2 ELSE 3 END,
                     c.pontos DESC, COALESCE(c.minutos, 0) DESC, c.em DESC;

           -- 14) Onde o cronômetro mais correu.
           SELECT TOP 5 LEFT(t.titulo, 400) AS titulo, SUM(CAST(s.segundos AS BIGINT)) AS segundos
             FROM gestor.sessoes_de_tempo s
             JOIN gestor.tarefas t ON t.id = s.tarefa_id
            WHERE s.pessoa_id = @eu AND s.iniciou_em >= @ini AND s.iniciou_em < @fim
            GROUP BY s.tarefa_id, LEFT(t.titulo, 400)
           HAVING SUM(CAST(s.segundos AS BIGINT)) >= 60
            ORDER BY segundos DESC;

           -- 15) Projetos em que mais entreguei.
           SELECT TOP 3 p.nome, COUNT(*) AS n
             FROM @c c JOIN gestor.projetos p ON CAST(p.id AS NVARCHAR(100)) = c.projeto_id
            GROUP BY p.id, p.nome
            ORDER BY n DESC, p.nome;

           -- 16) Tarefas que criei para outras pessoas e comentários que escrevi.
           SELECT (SELECT COUNT(*) FROM gestor.tarefas
                    WHERE criado_por = @eu AND responsavel_id <> @eu
                      AND criada_em >= @ini AND criada_em < @fim) AS delegadas,
                  (SELECT COUNT(*) FROM gestor.comentarios
                    WHERE autor_id = @eu AND criado_em >= @ini AND criado_em < @fim) AS comentarios;

           -- 17) Minutos em reunião (presença de mais de 10 h é sinal perdido, não conta).
           SELECT COALESCE(SUM(m), 0) AS minutos FROM (
             SELECT DATEDIFF(MINUTE, entrou_em, ultimo_sinal) AS m FROM gestor.reuniao_presencas
              WHERE pessoa_id = @eu AND entrou_em >= @ini AND entrou_em < @fim) x
            WHERE m BETWEEN 0 AND 600;

           -- 18) Minutos de foco (sessões de foco encerradas).
           SELECT COALESCE(SUM(CAST(minutos AS BIGINT)), 0) AS minutos FROM gestor.sessoes_de_foco
            WHERE pessoa_id = @eu AND encerrou_em >= @ini AND encerrou_em < @fim;

           -- 19) A última do ano.
           SELECT TOP 1 dia, titulo FROM @c ORDER BY dia DESC, em DESC;

           -- 20) Horas, em média, entre criar e concluir (sem rotina; mais de 90 dias é cadastro antigo).
           SELECT AVG(CAST(h AS FLOAT)) AS horas, COUNT(*) AS n FROM (
             SELECT DATEDIFF(HOUR, criada, em) AS h FROM @c WHERE rotina = 0 AND criada IS NOT NULL) x
            WHERE h BETWEEN 0 AND 2160;

           -- 21) Das que criei para outras pessoas, quantas foram concluídas.
           SELECT COUNT(*) AS n FROM gestor.tarefas
            WHERE criado_por = @eu AND responsavel_id <> @eu AND situacao = 'concluida'
              AND criada_em >= @ini AND criada_em < @fim;`,
    );

  const sets = r.recordsets as unknown as Record<string, unknown>[][];
  const porDia = (sets[0] ?? []) as {
    dia: unknown;
    n: number;
    com_prazo: number;
    no_prazo: number;
  }[];
  const porHora = Array<number>(24).fill(0);
  for (const l of (sets[1] ?? []) as { hora: number; n: number }[]) porHora[num(l.hora)] = num(l.n);
  const prim = ((sets[2] ?? [])[0] ?? null) as { dia: unknown; titulo: string } | null;
  const tempo = ((sets[3] ?? [])[0] ?? {}) as { segundos?: unknown; dias?: unknown };
  const pack = ((sets[4] ?? []) as { dia: unknown; total: number; feitas: number }[])
    .map((l) => ({ dia: isoDia(l.dia), fechado: l.total > 0 && l.feitas >= l.total }))
    .sort((a, b) => a.dia.localeCompare(b.dia));
  const mural = ((sets[5] ?? [])[0] ?? {}) as {
    recebidos?: unknown;
    dados?: unknown;
    reacoes?: unknown;
  };
  const enviadas = ((sets[6] ?? [])[0] ?? {}) as { enviadas?: unknown };
  const top = (i: number): PessoaDoTop[] =>
    ((sets[i] ?? []) as { nome: string; n: number }[]).map((l) => ({
      nome: String(l.nome),
      n: num(l.n),
    }));
  const reunioes = ((sets[9] ?? [])[0] ?? {}) as { n?: unknown };
  const ativos = ((sets[10] ?? [])[0] ?? {}) as { dias?: unknown; desde?: unknown };
  const pos = ((sets[11] ?? [])[0] ?? {}) as { total?: unknown; meu?: unknown; posicao?: unknown };
  const soma = ((sets[12] ?? [])[0] ?? {}) as {
    pontos?: unknown;
    alta?: unknown;
    minutos?: unknown;
  };
  const destaques = (
    (sets[13] ?? []) as {
      titulo: string;
      prioridade: unknown;
      pontos: unknown;
      dia: unknown;
      projeto: unknown;
    }[]
  ).map((l) => ({
    titulo: String(l.titulo),
    prioridade: String(l.prioridade ?? ""),
    pontos: num(l.pontos),
    dia: isoDia(l.dia),
    projeto: l.projeto ? String(l.projeto) : null,
  }));
  const topTempo = ((sets[14] ?? []) as { titulo: string; segundos: unknown }[]).map((l) => ({
    titulo: String(l.titulo),
    segundos: num(l.segundos),
  }));
  const social = ((sets[16] ?? [])[0] ?? {}) as { delegadas?: unknown; comentarios?: unknown };
  const reuniao = ((sets[17] ?? [])[0] ?? {}) as { minutos?: unknown };
  const foco = ((sets[18] ?? [])[0] ?? {}) as { minutos?: unknown };
  const ult = ((sets[19] ?? [])[0] ?? null) as { dia: unknown; titulo: string } | null;
  const velocidade = ((sets[20] ?? [])[0] ?? {}) as { horas?: unknown; n?: unknown };
  const delegConc = ((sets[21] ?? [])[0] ?? {}) as { n?: unknown };

  // Sequência = dias DE PACK seguidos fechados (fim de semana sem pack não quebra).
  let seq = 0;
  let maior = 0;
  for (const d of pack) {
    seq = d.fechado ? seq + 1 : 0;
    if (seq > maior) maior = seq;
  }

  return {
    ano: dados.ano,
    desde: ativos.desde ? isoDia(ativos.desde) : null,
    concluidas: porDia.reduce((s, l) => s + num(l.n), 0),
    comPrazo: porDia.reduce((s, l) => s + num(l.com_prazo), 0),
    noPrazo: porDia.reduce((s, l) => s + num(l.no_prazo), 0),
    dias: porDia
      .map((l) => ({ dia: isoDia(l.dia), concluidas: num(l.n) }))
      .sort((a, b) => a.dia.localeCompare(b.dia)),
    porHora,
    primeira: prim ? { dia: isoDia(prim.dia), titulo: String(prim.titulo) } : null,
    ultima: ult ? { dia: isoDia(ult.dia), titulo: String(ult.titulo) } : null,
    horasParaConcluir:
      num(velocidade.n) >= 5 && velocidade.horas != null ? Number(velocidade.horas) : null,
    delegadasConcluidas: num(delegConc.n),
    // SUM de BIGINT volta como texto no mssql.
    segundos: num(tempo.segundos),
    diasCronometrados: num(tempo.dias),
    diasDePack: pack.length,
    packsFechados: pack.filter((d) => d.fechado).length,
    maiorSequenciaDePack: maior,
    agradecimentosRecebidos: numOuNulo(mural.recebidos),
    agradecimentosDados: numOuNulo(mural.dados),
    reacoesRecebidas: numOuNulo(mural.reacoes),
    mensagensEnviadas: num(enviadas.enviadas),
    topConversas: top(7),
    topParceiros: top(8),
    reunioes: num(reunioes.n),
    diasAtivos: num(ativos.dias),
    pontos: num(soma.pontos),
    altaPrioridade: num(soma.alta),
    minutosEstimados: num(soma.minutos),
    destaques,
    topTempo,
    topProjetos: top(15),
    delegadas: num(social.delegadas),
    comentarios: num(social.comentarios),
    minutosEmReuniao: num(reuniao.minutos),
    minutosDeFoco: num(foco.minutos),
    posicao: pos.meu ? num(pos.posicao) : null,
    totalDePessoas: num(pos.total),
  };
}
