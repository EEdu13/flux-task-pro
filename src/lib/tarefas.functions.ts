import { ultimoDiaUtilAntesDeHoje } from "./dias-uteis";
import { createServerFn } from "@tanstack/react-start";
import {
  comSessao,
  comSessaoSemEntrada,
  semIdentidade,
} from "@/integrations/iam/funcao-com-sessao";

/* A tarefa — bloco C, o eixo.
 *
 * Treze tabelas dependem desta. E é ela que conserta o defeito central: hoje
 * `createTask` é um `setState`, então a tarefa nasce no navegador de quem a
 * criou e não sai de lá. Delegar era escrever um bilhete e guardar na própria
 * gaveta — quem recebeu nunca soube, e quem mandou continuava vendo a tarefa
 * como se estivesse encaminhada.
 *
 * Esta passagem cuida SÓ de `gestor.tarefas`. Checklist, comentários,
 * histórico, menções, etiquetas e recorrência semanal são o bloco D. Separar
 * as duas tem uma razão prática: se esta der problema em produção, o estrago
 * fica numa tabela só e o resto continua no navegador, funcionando como hoje.
 */

export type TarefaDoBanco = {
  id: string;
  title: string;
  description?: string;
  sector: string;
  createdBy: string;
  assigneeId: string;
  frequency: "diaria" | "alternado" | "semanal" | "quinzenal" | "mensal" | "anual";
  status: "pendente" | "andamento" | "concluida";
  priority: "baixa" | "media" | "alta";
  score: number;
  /** ISO; `null` = sem prazo. */
  dueDate: string | null;
  /** "HH:mm" quando a pessoa escolheu o horário do prazo. */
  dueTime: string | null;
  /** ISO do início (Gantt); `null` = não definido. */
  startDate: string | null;
  recurring: boolean;
  recurringUntil?: string | null;
  recurringMonthDay?: number | null;
  /** Recorrente: mostra o que ficou nas ocorrências anteriores. Ver `Task.keepHistory`. */
  keepHistory: boolean;
  /** 0 = domingo … 6 = sábado. Ver `dias` em `COLUNAS_TAREFA`. */
  recurringWeekdays: number[];
  /** Nomes das etiquetas, em ordem alfabética. Ver `etiquetas` em `COLUNAS_TAREFA`. */
  tags: string[];
  /** Ids das pessoas mencionadas. */
  mentions: string[];
  /** Exige comprovante e o banco já tem anexo para ele. Ver `COLUNAS_TAREFA`. */
  hasProof: boolean;
  /** Quantos itens o checklist tem e quantos estão marcados. Ver `COLUNAS_TAREFA`. */
  checklistResumo: { total: number; feitos: number };
  estimatedMinutes?: number;
  requireProof?: boolean;
  inPack?: boolean;
  order: number;
  createdAt: string;
  projectId?: string;
  /** Quando foi marcada como concluída — o clique, pelo relógio do banco. */
  completedAt?: string | null;
  /** O dia em que de fato terminou, quando a pessoa informou ("yyyy-MM-dd"). */
  actualCompletionDate?: string | null;
  /** As reações de cada pessoa — ver `reacoes.functions.ts`. Só na listagem. */
  reactions?: { userId: string; emoji: string }[];
};

/* Os valores que o CHECK de gestor.tarefas.frequencia aceita. "quinzenal"
   (a cada 15 dias) exige a trava do banco atualizada junto — sem ela, gravar
   uma quinzenal é recusado pelo banco. */
const FREQUENCIAS = ["diaria", "alternado", "semanal", "quinzenal", "mensal", "anual"] as const;
const SITUACOES = ["pendente", "andamento", "concluida"] as const;
const PRIORIDADES = ["baixa", "media", "alta"] as const;

const pessoa = (v: unknown): number => {
  const n = Number(typeof v === "string" || typeof v === "number" ? v : NaN);
  if (!Number.isInteger(n) || n <= 0) throw new Error("Pessoa inválida");
  return n;
};
const texto = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const guid = (v: unknown): string | null =>
  typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null;

const DIA_EM_BRASILIA = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** "yyyy-MM-dd" do dia de `d` no calendário de Brasília. */
const diaEmBrasilia = (d: Date): string => DIA_EM_BRASILIA.format(d);

/**
 * As tarefas que esta pessoa pode ver.
 *
 * A regra é decidida INTEIRAMENTE no servidor, a partir do papel gravado em
 * `gestor.perfis` no login e do organograma de `dbo.COLABORADORES` e
 * `dbo.COLABORADORES_EXTERNOS`, não do navegador:
 *
 *   gerente     → todas
 *   os demais   → as suas (responsável ou criador), as de quem responde a
 *                 elas no organograma e as em que foram mencionadas
 *
 * Ver `sqlListaDeTarefas` em `permissoes.server.ts`.
 *
 * Quem não tem papel registrado cai em `adm`, que é a regra mais restrita.
 * Errar para o lado de mostrar menos é recuperável; errar para o outro lado
 * vaza a tarefa de todo mundo.
 */
export const listarTarefas = createServerFn({ method: "POST" }).handler(
  comSessaoSemEntrada(async (eu): Promise<{ tarefas: TarefaDoBanco[] }> => {
    const { papelEsetor } = await import("@/lib/perfil.functions");
    const { papel } = await papelEsetor(eu);

    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();

    /* O filtro é montado aqui, e não passado como parâmetro, porque `papel`
       veio do banco — não há valor de fora entrando na consulta. Os ids
       continuam parametrizados.

       O "time" de cada um é quem responde a ele no organograma, não o setor
       (decisão do usuário, 07/10/2026): ver o setor inteiro mostrava a tarefa
       de todo mundo do setor. A gerência continua vendo tudo. */
    const { sqlListaDeTarefas, SQL_PREPARA_SUBORDINADOS } = await import("@/lib/permissoes.server");
    const filtro = sqlListaDeTarefas(papel, "t.");

    const req = pool.request().input("eu", sql.Int, eu);

    /* Os parênteses no filtro acima não são enfeite: sem eles, o `OR` interno
       se misturaria com o `AND arquivada_em IS NULL` abaixo, e uma tarefa
       arquivada de outra pessoa voltaria a aparecer. É o tipo de erro que
       nenhum teste de tela pega.

       `criada_em` no futuro é a próxima ocorrência de uma recorrente que ainda
       não chegou ao dia dela — ver `nasceEm` em `salvarTarefa`. Ela existe no
       banco, mas só aparece quando nasce. */
    /* As reações vêm numa coluna só, "467:❤️|512:👍": uma consulta por
       tarefa para elas seria uma ida ao banco por cartão do quadro. */
    const r = await req.query(
      `${SQL_PREPARA_SUBORDINADOS}
       SELECT ${COLUNAS_TAREFA},
              (SELECT STRING_AGG(CAST(CAST(rx.pessoa_id AS varchar(12)) AS nvarchar(12)) + N':' + rx.emoji, N'|')
                 FROM gestor.reacoes_tarefa rx WHERE rx.tarefa_id = t.id) AS reacoes
         FROM gestor.tarefas t
        WHERE ${filtro} AND arquivada_em IS NULL AND criada_em <= SYSDATETIMEOFFSET()
        ORDER BY ordem, criada_em DESC`,
    );

    return {
      tarefas: (r.recordset as (LinhaTarefa & { reacoes: string | null })[]).map((l) => ({
        ...paraApp(l),
        reactions: (l.reacoes ?? "")
          .split("|")
          .map((par) => {
            const i = par.indexOf(":");
            return { userId: par.slice(0, i), emoji: par.slice(i + 1) };
          })
          .filter((x) => x.userId && x.emoji),
      })),
    };
  }),
);

/** As colunas de `gestor.tarefas` que `paraApp` sabe converter. A tabela
 *  precisa vir com o apelido `t`.
 *  O horário sai como texto "HH:mm": um TIME viraria Date do JS e passaria
 *  pelo fuso no caminho.
 *  Os dias da semana da recorrência vêm junto, embora morem em outra tabela:
 *  sem eles, concluir uma semanal "de segunda a sexta" sem abrir a tarefa —
 *  como se faz no pack — calculava a próxima para dali a sete dias.
 *  Etiquetas e menções vêm pelo mesmo motivo: sem elas, a busca por #tag e a
 *  aba "Mencionaram-me" só enxergavam as tarefas que a pessoa já tinha aberto.
 *  As etiquetas são separadas por NCHAR(31), e não por vírgula, porque a do
 *  projeto é o nome dele, e nome de projeto pode ter vírgula. O CAST para MAX
 *  tira o teto de 4000 caracteres do STRING_AGG, que derrubaria a lista
 *  inteira por causa de uma tarefa só.
 *  O `INNER LOOP JOIN` das etiquetas é de propósito (03/11/2026): sem ele o
 *  banco percorria as 44 etiquetas para CADA tarefa e procurava cada par —
 *  347 mil leituras por listagem do gerente, 90% do custo da consulta mais
 *  pesada do CONECTA. Com a dica, ele parte das etiquetas da tarefa (pela
 *  chave primária) e busca o nome de cada uma: 3 mil leituras.
 *  `tem_comprovante` diz se a tarefa que exige comprovante já tem anexo, nela
 *  ou num comentário. Os anexos só chegam quando a tarefa é aberta, e sem esta
 *  coluna concluir pelo quadro era barrado mesmo com o comprovante enviado.
 *  `passos` e `passos_feitos` são o "✓ 2/5" do cartão: o checklist em si só
 *  chega quando a tarefa é aberta, e o cartão de quem não a abriu não mostrava
 *  progresso nenhum. */
export const COLUNAS_TAREFA = `id, titulo, descricao, setor, criado_por, responsavel_id, projeto_id,
                               frequencia, situacao, prioridade, pontos, prazo, inicio, recorrente,
                               recorre_ate, dia_do_mes, minutos_estimados, exige_comprovante,
                               no_pack, ordem, criada_em, concluida_em, data_real_de_conclusao,
                               manter_historico, serie_id,
                               CONVERT(CHAR(5), horario, 108) AS horario,
                               (SELECT STRING_AGG(CAST(d.dia_da_semana AS VARCHAR(1)), ',')
                                  FROM gestor.dias_de_recorrencia d
                                 WHERE d.tarefa_id = t.id) AS dias,
                               (SELECT STRING_AGG(CAST(e.nome AS NVARCHAR(MAX)), NCHAR(31))
                                       WITHIN GROUP (ORDER BY e.nome)
                                  FROM gestor.tarefa_etiquetas te
                                  INNER LOOP JOIN gestor.etiquetas e ON e.id = te.etiqueta_id
                                 WHERE te.tarefa_id = t.id) AS etiquetas,
                               (SELECT STRING_AGG(CAST(m.pessoa_id AS VARCHAR(MAX)), ',')
                                  FROM gestor.mencoes m
                                 WHERE m.tarefa_id = t.id) AS mencoes,
                               CASE WHEN t.exige_comprovante = 1 AND (
                                      EXISTS (SELECT 1 FROM gestor.anexos a
                                               WHERE a.dono_tipo = 'tarefa' AND a.dono_id = t.id)
                                   OR EXISTS (SELECT 1 FROM gestor.anexos a
                                                JOIN gestor.comentarios c ON c.id = a.dono_id
                                               WHERE a.dono_tipo = 'comentario' AND c.tarefa_id = t.id))
                                    THEN 1 ELSE 0 END AS tem_comprovante,
                               (SELECT COUNT(*) FROM gestor.itens_de_checklist i
                                 WHERE i.tarefa_id = t.id) AS passos,
                               (SELECT COUNT(*) FROM gestor.itens_de_checklist i
                                 WHERE i.tarefa_id = t.id AND i.feito = 1) AS passos_feitos`;

/** O separador das etiquetas em `COLUNAS_TAREFA`. */
const SEPARADOR_DE_ETIQUETAS = "\u001f";

export type LinhaTarefa = {
  id: string;
  titulo: string;
  descricao: string | null;
  setor: string;
  criado_por: number;
  responsavel_id: number;
  projeto_id: string | null;
  frequencia: string;
  situacao: string;
  prioridade: string;
  pontos: number;
  prazo: Date | null;
  /** O início do Gantt (17/11/2026). Opcional no tipo: leituras com colunas próprias não o trazem. */
  inicio?: Date | null;
  recorrente: boolean;
  recorre_ate: Date | null;
  dia_do_mes: number | null;
  minutos_estimados: number | null;
  exige_comprovante: boolean;
  no_pack: boolean;
  ordem: number;
  criada_em: Date;
  concluida_em: Date | null;
  /** DATE: o driver entrega meia-noite UTC do dia (useUTC, o padrão do mssql). */
  data_real_de_conclusao: Date | null;
  manter_historico: boolean;
  /** O que liga as ocorrências de uma série. Não vai para a tela. */
  serie_id: string | null;
  /** "HH:mm" — ver `COLUNAS_TAREFA`. */
  horario: string | null;
  /** "1,2,3,4,5" — ver `COLUNAS_TAREFA`. */
  dias: string | null;
  /** Nomes separados por NCHAR(31) — ver `COLUNAS_TAREFA`. */
  etiquetas: string | null;
  /** "467,512" — ver `COLUNAS_TAREFA`. */
  mencoes: string | null;
  /** 1 quando exige comprovante e já tem anexo — ver `COLUNAS_TAREFA`. */
  tem_comprovante: number;
  /** Itens do checklist, e quantos estão marcados — ver `COLUNAS_TAREFA`. */
  passos: number;
  passos_feitos: number;
};

/** Do formato do banco para o que a interface já espera. */
export function paraApp(t: LinhaTarefa): TarefaDoBanco {
  const emLista = <T extends readonly string[]>(lista: T, v: string, padrao: T[number]) =>
    (lista as readonly string[]).includes(v) ? (v as T[number]) : padrao;

  return {
    id: t.id,
    title: t.titulo,
    description: t.descricao ?? undefined,
    sector: t.setor,
    // `User.id` é string em toda a interface — comparar 467 com "467" daria
    // falso, e a tarefa não apareceria para o dono.
    createdBy: String(t.criado_por),
    assigneeId: String(t.responsavel_id),
    frequency: emLista(FREQUENCIAS, t.frequencia, "diaria"),
    status: emLista(SITUACOES, t.situacao, "pendente"),
    priority: emLista(PRIORIDADES, t.prioridade, "media"),
    score: t.pontos,
    dueDate: t.prazo ? t.prazo.toISOString() : null,
    dueTime: t.prazo && t.horario ? t.horario : null,
    startDate: t.inicio ? t.inicio.toISOString() : null,
    recurring: !!t.recorrente,
    recurringUntil: t.recorre_ate ? t.recorre_ate.toISOString() : null,
    recurringMonthDay: t.dia_do_mes,
    keepHistory: !!t.manter_historico,
    recurringWeekdays: (t.dias ?? "")
      .split(",")
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      .sort((a, b) => a - b),
    tags: (t.etiquetas ?? "").split(SEPARADOR_DE_ETIQUETAS).filter(Boolean),
    mentions: (t.mencoes ?? "").split(",").filter(Boolean),
    hasProof: !!t.tem_comprovante,
    checklistResumo: { total: t.passos ?? 0, feitos: t.passos_feitos ?? 0 },
    estimatedMinutes: t.minutos_estimados ?? undefined,
    requireProof: !!t.exige_comprovante,
    inPack: !!t.no_pack,
    order: t.ordem,
    createdAt: t.criada_em.toISOString(),
    projectId: t.projeto_id ?? undefined,
    completedAt: t.concluida_em ? t.concluida_em.toISOString() : null,
    actualCompletionDate: t.data_real_de_conclusao
      ? t.data_real_de_conclusao.toISOString().slice(0, 10)
      : null,
  };
}

/** O que a gravação aceita. Sem campo de identidade — o `semIdentidade` recusa. */
export type EntradaTarefa = {
  id: string | null;
  titulo: string;
  descricao: string | null;
  setor: string;
  responsavelId: number;
  projetoId: string | null;
  frequencia: string;
  situacao: string;
  prioridade: string;
  pontos: number;
  /** `null` = sem prazo. */
  prazo: Date | null;
  /** "HH:mm". Com ele, o SQL acerta a hora do prazo para bater. */
  horario: string | null;
  /**
   * O início do Gantt (17/11/2026). Só é gravado com `mexeNoInicio`: quem não manda o campo (a aba
   * aberta com a versão de antes, a API, a próxima ocorrência) deixa o banco com o que já tinha —
   * a gravação reescreve a linha inteira, e sem esta trava apagaria o início de quem o definiu.
   */
  inicio?: Date | null;
  mexeNoInicio?: boolean;
  recorrente: boolean;
  recorreAte: Date | null;
  diaDoMes: number | null;
  /** Manter o histórico entre as ocorrências (22/12/2026). Ausente = não mexe, como o início:
   *  a aba com a versão de antes não pode desligar a opção de quem a marcou. */
  manterHistorico?: boolean;
  minutosEstimados: number | null;
  exigeComprovante: boolean;
  noPack: boolean;
  ordem: number;
  /** Texto da linha "criou" no histórico. Só vale quando a tarefa é nova. */
  origem: string | null;
  /** "yyyy-MM-dd" do dia em que a tarefa de fato terminou, quando informado. */
  dataReal: string | null;
  /** Quando a próxima ocorrência de uma recorrente passa a existir na tela. */
  nasceEm: Date | null;
  /** A ocorrência que gerou esta — de onde vêm dias, etiquetas e checklist. */
  anteriorId: string | null;
};

type GravacaoDaTarefa = {
  id: string;
  nova: boolean;
  /**
   * Próxima ocorrência que já existia (mesmo título, responsável e prazo) e por
   * isso não foi criada de novo. Quem chamou não tem o que completar nela.
   */
  ignorada?: boolean;
  /** A próxima ocorrência, quando esta gravação concluiu e ela já nasceu. Ver `salvarTarefa`. */
  proxima?: TarefaDoBanco | null;
};

/**
 * A ocorrência que acabou de nascer, no formato da lista, para a tela pôr no
 * quadro sem esperar a releitura. Só se já nasceu (`criada_em` não está no
 * futuro): a do pack que nasce amanhã continua escondida até lá.
 */
async function lerOcorrenciaNascida(id: string): Promise<TarefaDoBanco | null> {
  try {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("id", sql.UniqueIdentifier, id)
      .query(
        `SELECT ${COLUNAS_TAREFA} FROM gestor.tarefas t
          WHERE t.id=@id AND t.arquivada_em IS NULL AND t.criada_em <= SYSDATETIMEOFFSET()`,
      );
    const linha = r.recordset[0] as LinhaTarefa | undefined;
    return linha ? { ...paraApp(linha), reactions: [] } : null;
  } catch (e) {
    // A releitura da lista a traz depois; não vale derrubar a conclusão por isso.
    console.warn("[tarefas] próxima ocorrência não foi lida:", (e as Error)?.message);
    return null;
  }
}

export const salvarTarefa = createServerFn({ method: "POST" })
  .validator(
    semIdentidade(
      (e: {
        id?: string;
        title: string;
        description?: string;
        sector: string;
        assigneeId: string;
        projectId?: string;
        frequency?: string;
        status?: string;
        priority?: string;
        score?: number;
        /** ISO; `null` = sem prazo. */
        dueDate: string | null;
        /** "HH:mm", o horário escolhido para o prazo. */
        dueTime?: string | null;
        /** ISO do início (Gantt). Ausente = não mexe; `null` = tira o início. */
        startDate?: string | null;
        recurring?: boolean;
        recurringUntil?: string | null;
        recurringMonthDay?: number | null;
        /** Ausente = não mexe. */
        keepHistory?: boolean;
        estimatedMinutes?: number;
        requireProof?: boolean;
        inPack?: boolean;
        order?: number;
        /** De onde a tarefa veio: "criou pelo modelo de pack …", "… a partir da ata …". */
        origin?: string;
        /** "yyyy-MM-dd": o dia em que de fato terminou, se não foi o do clique. */
        actualCompletionDate?: string | null;
        /** ISO. Só na próxima ocorrência de uma recorrente: quando ela nasce. */
        availableFrom?: string | null;
        /** Também só na próxima ocorrência: o id da que foi concluída. */
        previousId?: string | null;
      }): EntradaTarefa => {
        const titulo = texto(e?.title, 200);
        if (!titulo) throw new Error("A tarefa precisa de um título");

        /* Nulo é "sem prazo", uma escolha. Texto que não vira data continua
           sendo erro — não pode virar "sem prazo" por acidente. */
        const prazo =
          e?.dueDate === null || e?.dueDate === undefined || e?.dueDate === ""
            ? null
            : new Date(typeof e.dueDate === "string" ? e.dueDate : NaN);
        if (prazo && Number.isNaN(prazo.getTime())) throw new Error("Prazo inválido");
        const horario =
          prazo && typeof e?.dueTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(e.dueTime)
            ? e.dueTime
            : null;

        /* O início segue a mesma regra do prazo (nulo = sem início; texto que não vira data é
           erro), com uma diferença: AUSENTE quer dizer "não mexe", e não "sem início". A ordem
           início ≤ prazo não é conferida aqui: o diálogo da tarefa muda o prazo e devolve o início
           como estava, e barrar essa gravação travaria o diálogo. O Gantt desenha a barra a partir
           do dia do prazo quando o início passou dele. */
        const mexeNoInicio = e?.startDate !== undefined;
        const inicio =
          e?.startDate === undefined || e.startDate === null || e.startDate === ""
            ? null
            : new Date(typeof e.startDate === "string" ? e.startDate : NaN);
        if (inicio && Number.isNaN(inicio.getTime())) throw new Error("Início inválido");

        const numero = (v: unknown, teto: number): number | null => {
          const n = Number(v);
          return Number.isFinite(n) && n > 0 ? Math.min(teto, Math.trunc(n)) : null;
        };

        /* -1 é "último dia do mês" e -2 "último dia útil" — os valores que o
           CHECK da tabela aceita além de 1..31, e os que `proximaOcorrencia` entende. */
        const dia = Number(e?.recurringMonthDay);
        const diaDoMes =
          e?.recurringMonthDay === null || e?.recurringMonthDay === undefined
            ? null
            : dia === -1 || dia === -2 || (Number.isInteger(dia) && dia >= 1 && dia <= 31)
              ? dia
              : null;

        return {
          id: guid(e?.id),
          titulo,
          descricao: texto(e?.description, 100_000) || null,
          setor: texto(e?.sector, 40) || "sem-setor",
          responsavelId: pessoa(e?.assigneeId),
          projetoId: guid(e?.projectId),
          frequencia: (FREQUENCIAS as readonly string[]).includes(e?.frequency ?? "")
            ? e!.frequency!
            : "diaria",
          situacao: (SITUACOES as readonly string[]).includes(e?.status ?? "")
            ? e!.status!
            : "pendente",
          prioridade: (PRIORIDADES as readonly string[]).includes(e?.priority ?? "")
            ? e!.priority!
            : "media",
          /* Teto de 100 (auditoria de 08/10/2026). Era 10.000: uma tarefa
             criada para si mesmo já concluída rendia ~11 mil pontos de uma
             vez. As tarefas de verdade usam 10, 15 ou 20. */
          pontos: Math.max(0, Math.min(100, Math.trunc(Number(e?.score) || 0))),
          prazo,
          horario,
          inicio,
          mexeNoInicio,
          recorrente: e?.recurring === true,
          recorreAte:
            typeof e?.recurringUntil === "string" && !Number.isNaN(Date.parse(e.recurringUntil))
              ? new Date(e.recurringUntil)
              : null,
          diaDoMes,
          manterHistorico: typeof e?.keepHistory === "boolean" ? e.keepHistory : undefined,
          minutosEstimados: numero(e?.estimatedMinutes, 24 * 60),
          exigeComprovante: e?.requireProof === true,
          noPack: e?.inPack === true,
          ordem: Math.max(0, Math.trunc(Number(e?.order) || 0)),
          origem: texto(e?.origin, 500) || null,
          /* Só o formato aqui; o "não pode ser no futuro" é conferido no SQL,
             contra o dia de hoje em Brasília e não o relógio de quem mandou. */
          dataReal:
            typeof e?.actualCompletionDate === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(e.actualCompletionDate) &&
            !Number.isNaN(Date.parse(`${e.actualCompletionDate}T00:00:00Z`))
              ? e.actualCompletionDate
              : null,
          /* No futuro e perto: é "amanhã, à meia-noite". Passado ou agora não
             muda nada (nasce já), e o teto de 48h impede que um valor torto
             esconda uma tarefa por semanas. */
          nasceEm: (() => {
            const quando =
              typeof e?.availableFrom === "string" ? new Date(e.availableFrom) : new Date(NaN);
            const falta = quando.getTime() - Date.now();
            return falta > 0 && falta <= 48 * 3600e3 ? quando : null;
          })(),
          anteriorId: guid(e?.previousId),
        };
      },
    ),
  )
  .handler(
    comSessao(async (eu, d: EntradaTarefa): Promise<GravacaoDaTarefa> => {
      /* A fechadura. Tarefa que já existe só é regravada por quem a enxerga
         (ver `permissoes.server.ts`); título, descrição, pontos e "exigir
         comprovante" só mudam pela mão de quem criou, do chefe ou da gerência —
         dos outros, o banco guarda o que já tinha. Era a tela que decidia, e
         uma chamada feita à mão regravava a tarefa de qualquer um. Tarefa nova
         não tem o que conferir: qualquer pessoa cria para qualquer pessoa. */
      const { permissaoNaTarefa } = await import("@/lib/permissoes.server");
      const permissao = d.id ? await permissaoNaTarefa(eu, d.id) : null;
      if (permissao?.existe && !permissao.ver) {
        throw new Error("Você não tem acesso a esta tarefa.");
      }
      /* Quem só ENXERGA a tarefa — foi mencionado, por exemplo — comenta e
         acompanha, mas não troca o responsável, não muda a situação nem o
         prazo. Isso é de quem a tarefa é (o responsável) e de quem manda nela
         (quem criou, a chefia, a gerência). Antes, o mencionado conseguia
         passar a tarefa para si, concluir e levar os pontos (auditoria de
         08/10/2026). */
      if (permissao?.existe && !permissao.conteudo) {
        const { getPool, sql } = await import("@/integrations/db.server");
        const pool = await getPool();
        const atual = (
          await pool
            .request()
            .input("id", sql.UniqueIdentifier, d.id)
            .query(
              `SELECT responsavel_id, situacao, prazo, inicio FROM gestor.tarefas WHERE id=@id`,
            )
        ).recordset[0] as
          | { responsavel_id: number; situacao: string; prazo: Date | null; inicio: Date | null }
          | undefined;
        if (atual && atual.responsavel_id !== eu) {
          /* O prazo vai e volta pela tela com o horário acertado no SQL; só conta como mudança
             o que muda o DIA, e o dia de Brasília. Até 17/11/2026 era o dia em UTC: 20/11 às
             23:59 (21/11 em UTC) e 21/11 às 09:00 eram "o mesmo dia", e quem só fora mencionado
             passava a tarefa para o dia seguinte. O início do Gantt segue a mesma regra, e só
             conta quando veio na gravação. */
          const mesmoDia = (a: Date | null | undefined, b: Date | null | undefined) =>
            (a?.getTime() ?? null) === (b?.getTime() ?? null) ||
            (!!a && !!b && diaEmBrasilia(a) === diaEmBrasilia(b));
          const mesmoPrazo = mesmoDia(atual.prazo, d.prazo);
          const mesmoInicio = !d.mexeNoInicio || mesmoDia(atual.inicio, d.inicio);
          if (
            d.responsavelId !== atual.responsavel_id ||
            d.situacao !== atual.situacao ||
            !mesmoPrazo ||
            !mesmoInicio
          ) {
            throw new Error(
              "Só o responsável, quem criou, a chefia ou a gerência mudam o responsável, a situação, o prazo ou o início desta tarefa.",
            );
          }
        }
      }
      const r = await gravarNoBanco(eu, d, !permissao?.existe || permissao.conteudo);
      // Nada gravado: era a próxima ocorrência, e ela já existia. Ver o INSERT.
      if (!r) return { id: d.id ?? "", nova: false, ignorada: true };
      /* A próxima que já nasceu volta junto (08/12/2026): a de hoje, depois
         de concluir com atraso a de ontem, e a de fora do pack, que nasce na
         hora. Sem isto ela só aparecia na releitura completa da lista, até 5
         minutos depois, e o aviso "o de hoje já está na sua lista" mentia
         nesse intervalo. */
      let proxima: TarefaDoBanco | null = null;
      // Antes da próxima: marcar e concluir no mesmo Salvar já nasce com a série ligada.
      if (r.historicoMudou) await acertarHistoricoDaSerie(eu, r.id);
      if (r.concluiu) {
        const criada = await criarProximaOcorrencia(eu, r.id);
        if (criada?.id && criada.aparece.getTime() <= Date.now()) {
          proxima = await lerOcorrenciaNascida(criada.id);
        }
      }
      /* `nova` diz a quem chamou se esta gravação CRIOU a tarefa. Quem grava o
         checklist em seguida precisa saber: os itens com que a tarefa nasceu
         fazem parte da criação, não são "adicionou" um por um. */
      return { id: r.id, nova: r.nova, proxima };
    }),
  );

/**
 * Cria uma tarefa NOVA por um caminho do servidor que não tem sessão: a API de integração
 * (`api-tarefas.server.ts`, 17/11/2026), em que outro sistema da empresa pede a tarefa.
 *
 * É a MESMA gravação da tela (`gravarNoBanco`), para a tarefa nascer igual: o aviso "Nova tarefa"
 * na sineta do responsável, a linha "criada" no histórico (com o texto de `origem`), o "atribuiu
 * para" e as etiquetas do projeto. `criador` é quem pediu a tarefa e vira o `criado_por`.
 *
 * Não é server function, de propósito (o mesmo cuidado de `registrarEntradaWhatsapp`): quem chama
 * é uma rota que já conferiu a chave do sistema; o navegador não alcança esta função.
 */
export async function criarTarefaPeloServidor(
  criador: number,
  d: Omit<EntradaTarefa, "id" | "situacao" | "dataReal" | "nasceEm" | "anteriorId">,
): Promise<string> {
  const r = await gravarNoBanco(
    criador,
    { ...d, id: null, situacao: "pendente", dataReal: null, nasceEm: null, anteriorId: null },
    true,
  );
  if (!r) throw new Error("A tarefa não foi gravada.");
  return r.id;
}

/**
 * "Manter o histórico" acabou de ser ligado ou desligado numa tarefa que já existia (22/12/2026).
 *
 * Ligado, junta as ocorrências de antes de `serie_id` existir, reconhecidas como no resto do
 * sistema: mesmo título e responsável. Só as que quem marcou já ENXERGA — quem vê a tarefa atual
 * passa a ver o histórico dela, e sem este filtro bastaria criar uma tarefa com o nome da de outra
 * pessoa para ler os anexos dela.
 *
 * Nos dois casos, a próxima que ainda não nasceu acompanha a escolha: ninguém a vê para marcar lá.
 *
 * Complemento, como o histórico: a tarefa já foi salva, e uma falha aqui fica no log.
 */
async function acertarHistoricoDaSerie(eu: number, id: string): Promise<void> {
  try {
    const { SQL_QUEM_SOU, SQL_PREPARA_SUBORDINADOS, SQL_VE_A_TAREFA } =
      await import("@/lib/permissoes.server");
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    await pool
      .request()
      .input("eu", sql.Int, eu)
      .input("id", sql.UniqueIdentifier, id)
      .query(
        `${SQL_QUEM_SOU}
       ${SQL_PREPARA_SUBORDINADOS}
       DECLARE @serie UNIQUEIDENTIFIER, @titulo NVARCHAR(200), @responsavel INT, @manter BIT;
       SELECT @serie = COALESCE(serie_id, id), @titulo = titulo,
              @responsavel = responsavel_id, @manter = manter_historico
         FROM gestor.tarefas WHERE id = @id;

       IF @manter = 1
       BEGIN
         UPDATE gestor.tarefas SET serie_id = @serie WHERE id = @id AND serie_id IS NULL;
         UPDATE t SET serie_id = @serie
           FROM gestor.tarefas t
          WHERE t.recorrente = 1 AND t.titulo = @titulo AND t.responsavel_id = @responsavel
            AND t.id <> @id AND t.serie_id IS NULL AND t.arquivada_em IS NULL
            AND ${SQL_VE_A_TAREFA};
       END

       UPDATE gestor.tarefas SET manter_historico = @manter
        WHERE serie_id = @serie AND id <> @id AND manter_historico <> @manter
          AND arquivada_em IS NULL AND criada_em > SYSDATETIMEOFFSET();`,
      );
  } catch (e) {
    console.error("[tarefas] histórico da série não foi acertado:", {
      tarefa: id,
      por: eu,
      erro: (e as Error)?.message,
    });
  }
}

/**
 * A próxima ocorrência de uma recorrente que acabou de ser concluída.
 *
 * Era o navegador que a criava, logo depois de concluir: se a gravação dela
 * falhasse, ou a janela fechasse no meio, a série parava sem aviso nenhum.
 * Aqui ela sai do mesmo pedido que gravou a conclusão, a partir do que o banco
 * tem da tarefa. A data é calculada no calendário de Brasília — ver
 * `proximaOcorrenciaEmBrasilia`.
 *
 * Complemento, como o histórico: uma falha aqui fica no log e não desfaz a
 * conclusão, que já foi gravada. E não duplica — o INSERT não cria a mesma
 * ocorrência duas vezes (ver `gravarNoBanco`), então a tela de quem ainda está
 * com a versão antiga do app, que também a cria, não gera uma segunda.
 *
 * Devolve o prazo da próxima, quando ela entra na lista e o id dela (nulo se
 * ela já existia), ou `null` se não há próxima (série encerrada, ou falhou).
 * Usam a resposta `estenderSerie` e `salvarTarefa`, que devolve à tela a que
 * já nasceu, e `arquivarTarefa`, no "excluir só esta" de uma recorrente.
 *
 * Quem criou a série continua sendo o criador da próxima (09/12/2026). Antes o
 * criador era quem concluiu, quase sempre quem recebeu a tarefa: da 2ª
 * ocorrência em diante ela passava a excluir e editar o que o chefe tinha
 * pedido, e o chefe deixava de ver a série e de saber que ela saiu. O PACK fica
 * de fora: o item é de quem o recebe (decisão de 09/11/2026), e com o chefe
 * como criador ele receberia um "Tarefa concluída" por item, todo dia.
 */
async function criarProximaOcorrencia(
  eu: number,
  id: string,
  origem = "criou pela recorrência, ao concluir a anterior",
): Promise<{ prazo: Date; aparece: Date; id: string | null } | null> {
  try {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("id", sql.UniqueIdentifier, id)
      .query(`SELECT ${COLUNAS_TAREFA} FROM gestor.tarefas t WHERE t.id=@id`);
    const linha = r.recordset[0] as LinhaTarefa | undefined;
    if (!linha || !linha.recorrente || !linha.prazo) return null;

    const { inicioDoDiaEmBrasilia, meiaNoiteDeAmanhaEmBrasilia, proximaOcorrenciaEmBrasilia } =
      await import("@/lib/recorrencia");
    const { fimDoPrazoEfetivo } = await import("@/lib/dias-uteis");
    const proxima = proximaOcorrenciaEmBrasilia(paraApp(linha));
    if (!proxima) return null;

    /* Nasce amanhã — ou, se a atual foi concluída ANTES do prazo, só
       depois do dia do prazo dela (15/10/2026). A mensal de 01/11
       concluída em 13/10 fazia a de 01/12 aparecer já no dia 14; a pessoa
       via uma pendente nova, concluía de novo, e o prazo saltava um mês
       por dia (01/12, 01/01…). Na diária nada muda: o prazo é hoje.

       E se a próxima é para HOJE (a de ontem concluída com atraso,
       28/10/2026), ela nasce já: o "amanhã" a esconderia até a meia-noite
       e o card do dia não abriria.

       A tela faz a mesma conta para dizer quando ela aparece — ver
       `quandoAparece`, em fim-da-serie.ts.

       Isso vale para o PACK. Fora dele, a próxima nasce na hora (decisão do
       usuário, 08/12/2026): quem conclui a recorrente de "Atribuídas a mim"
       quer ver a seguinte já na lista. A tela marca com o selo "Próxima
       repetição" no dia em que ela nasce, para ninguém achar que é a mesma
       (ver `ehProximaRepeticao`). O risco aceito: dá para concluir a seguinte
       em sequência. Os 5 s para trás são folga contra a diferença de relógio
       entre o servidor e o banco, que lê `criada_em <= agora`. */
    const nasceEm = !linha.no_pack
      ? new Date(Date.now() - 5_000)
      : new Date(
          Math.max(
            Math.min(
              meiaNoiteDeAmanhaEmBrasilia().getTime(),
              inicioDoDiaEmBrasilia(proxima).getTime(),
            ),
            fimDoPrazoEfetivo(linha.prazo) + 1,
          ),
        );

    /* A série ganha um id comum (22/12/2026), com "manter o histórico" marcado ou não: quem marcar
       depois encontra as anteriores mesmo que o título mude no caminho. */
    const serie = linha.serie_id ?? linha.id;
    if (!linha.serie_id) {
      await pool
        .request()
        .input("id", sql.UniqueIdentifier, id)
        .query(`UPDATE gestor.tarefas SET serie_id = id WHERE id = @id AND serie_id IS NULL`)
        .catch((e: unknown) =>
          console.warn("[tarefas] série não foi marcada:", (e as Error)?.message),
        );
    }

    const gravada = await gravarNoBanco(
      eu,
      {
        id: null,
        titulo: linha.titulo,
        descricao: linha.descricao,
        setor: linha.setor,
        responsavelId: linha.responsavel_id,
        projetoId: linha.projeto_id,
        frequencia: linha.frequencia,
        situacao: "pendente",
        prioridade: linha.prioridade,
        pontos: linha.pontos,
        prazo: proxima,
        horario: linha.horario,
        recorrente: true,
        recorreAte: linha.recorre_ate,
        diaDoMes: linha.dia_do_mes,
        manterHistorico: !!linha.manter_historico,
        minutosEstimados: linha.minutos_estimados,
        exigeComprovante: !!linha.exige_comprovante,
        noPack: !!linha.no_pack,
        ordem: linha.ordem,
        origem,
        dataReal: null,
        nasceEm,
        anteriorId: id,
      },
      true,
      linha.no_pack ? undefined : linha.criado_por,
      serie,
    );
    return { prazo: proxima, aparece: nasceEm, id: gravada?.id ?? null };
  } catch (e) {
    console.error("[tarefas] próxima ocorrência não foi criada:", {
      tarefa: id,
      por: eu,
      erro: (e as Error)?.message,
    });
    return null;
  }
}

/**
 * Estende uma série que acabou: o "Continuar" do aviso "Fim da série" (08/12/2026).
 *
 * Mudar o "repetir até" de uma tarefa já concluída não cria a próxima, porque
 * quem cria é a conclusão (`criarProximaOcorrencia`), e ela já passou. Foi
 * assim que séries de pack de 25/11 continuaram paradas mesmo depois de alguém
 * estender a data. Aqui as duas coisas vão juntas: o limite novo e a próxima
 * ocorrência.
 *
 * Só a partir da ÚLTIMA da série: concluída, e sem outra ativa depois dela com
 * o mesmo título e responsável. Estender a partir de uma ocorrência antiga
 * duplicaria a que já existe.
 *
 * `ate` é o dia "AAAA-MM-DD" (vale até 23:59 de Brasília); nulo é sem limite.
 */
export const estenderSerie = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((e: { id: string; ate?: string | null }) => {
      const id = guid(e?.id);
      if (!id) throw new Error("Tarefa inválida");
      const ate = typeof e?.ate === "string" && e.ate ? e.ate : null;
      if (ate && !/^\d{4}-\d{2}-\d{2}$/.test(ate)) throw new Error("Data inválida");
      return { id, ate };
    }),
  )
  .handler(
    comSessao(
      async (
        eu,
        d: { id: string; ate: string | null },
      ): Promise<{ proxima: string; aparece: string }> => {
        /* A mesma fechadura de mudar a situação ou o prazo: o responsável, quem
           criou, a chefia e a gerência. Quem só foi mencionado acompanha, mas
           não decide se a série continua. */
        const { permissaoNaTarefa } = await import("@/lib/permissoes.server");
        const permissao = await permissaoNaTarefa(eu, d.id);
        if (!permissao.ver) throw new Error("Você não tem acesso a esta tarefa.");

        const { getPool, sql } = await import("@/integrations/db.server");
        const pool = await getPool();
        const linha = (
          await pool
            .request()
            .input("id", sql.UniqueIdentifier, d.id)
            .query(
              `SELECT ${COLUNAS_TAREFA} FROM gestor.tarefas t
                WHERE t.id=@id AND t.arquivada_em IS NULL`,
            )
        ).recordset[0] as LinhaTarefa | undefined;
        if (!linha) throw new Error("Tarefa não encontrada.");
        if (!permissao.conteudo && linha.responsavel_id !== eu) {
          throw new Error("Só o responsável, quem criou, a chefia ou a gerência estendem a série.");
        }
        /* O aviso abre no clique de concluir, e a gravação da conclusão pode
           ainda estar a caminho. */
        if (linha.situacao !== "concluida" || !linha.prazo) {
          throw new Error(
            "A série se estende a partir da ocorrência concluída. Se acabou de concluir, tente de novo em instantes.",
          );
        }

        const segue = await pool
          .request()
          .input("id", sql.UniqueIdentifier, d.id)
          .input("titulo", sql.NVarChar, linha.titulo)
          .input("responsavel", sql.Int, linha.responsavel_id)
          .input("prazo", sql.DateTimeOffset, linha.prazo)
          .query(
            `SELECT TOP 1 1 AS segue FROM gestor.tarefas
              WHERE id <> @id AND recorrente = 1 AND titulo = @titulo
                AND responsavel_id = @responsavel AND prazo > @prazo
                AND arquivada_em IS NULL`,
          );
        if (segue.recordset.length > 0) {
          throw new Error("Esta série já continua: a próxima ocorrência existe.");
        }

        /* Confere ANTES de gravar: com um limite antes da próxima data, a série
           continuaria acabada e o "estendeu" do histórico mentiria. */
        const ate = d.ate ? new Date(`${d.ate}T23:59:59-03:00`) : null;
        const { proximaOcorrenciaEmBrasilia } = await import("@/lib/recorrencia");
        const prevista = proximaOcorrenciaEmBrasilia({
          ...paraApp(linha),
          recurring: true,
          recurringUntil: ate ? ate.toISOString() : null,
        });
        if (!prevista) {
          throw new Error(
            "Com essa data a série não tem próxima ocorrência. Escolha uma data mais adiante.",
          );
        }

        const texto = d.ate
          ? `estendeu a repetição até ${d.ate.slice(8, 10)}/${d.ate.slice(5, 7)}/${d.ate.slice(0, 4)}`
          : "estendeu a repetição, sem data para acabar";
        await pool
          .request()
          .input("id", sql.UniqueIdentifier, d.id)
          .input("ate", sql.DateTimeOffset, ate)
          .input("eu", sql.Int, eu)
          .input("texto", sql.NVarChar(500), texto)
          .query(
            `UPDATE gestor.tarefas SET recorrente = 1, recorre_ate = @ate WHERE id = @id;
             INSERT INTO gestor.historico_da_tarefa (tarefa_id, autor_id, tipo, texto)
             VALUES (@id, @eu, N'editada', @texto);`,
          );

        const criada = await criarProximaOcorrencia(eu, d.id);
        if (!criada) {
          throw new Error(
            "O limite foi estendido, mas a próxima ocorrência não foi criada. Tente de novo.",
          );
        }
        return { proxima: criada.prazo.toISOString(), aparece: criada.aparece.toISOString() };
      },
    ),
  );

/**
 * "Manter como está": o prazo fica no sábado, domingo ou feriado, por decisão
 * de alguém (15/12/2026). Não muda a tarefa: só deixa a linha no histórico,
 * que é o que faz a janela da tarefa parar de perguntar por aquele dia — e diz
 * a todos quem decidiu. Ver `prazo-sem-expediente.ts`.
 *
 * Decide quem muda o prazo (a mesma fechadura de `salvarTarefa`): o
 * responsável, quem criou, a chefia e a gerência. O dia é o que está no banco,
 * em Brasília; se ele não é mais um dia sem expediente, não há o que manter.
 */
export const manterPrazoSemExpediente = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((e: { id: string }) => {
      const id = guid(e?.id);
      if (!id) throw new Error("Tarefa inválida");
      return { id };
    }),
  )
  .handler(
    comSessao(async (eu, d: { id: string }): Promise<{ texto: string }> => {
      const { permissaoNaTarefa } = await import("@/lib/permissoes.server");
      const permissao = await permissaoNaTarefa(eu, d.id);
      if (!permissao.ver) throw new Error("Você não tem acesso a esta tarefa.");

      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();
      const linha = (
        await pool
          .request()
          .input("id", sql.UniqueIdentifier, d.id)
          .query(
            `SELECT responsavel_id, prazo FROM gestor.tarefas WHERE id=@id AND arquivada_em IS NULL`,
          )
      ).recordset[0] as { responsavel_id: number; prazo: Date | null } | undefined;
      if (!linha) throw new Error("Tarefa não encontrada.");
      if (!permissao.conteudo && linha.responsavel_id !== eu) {
        throw new Error("Só o responsável, quem criou, a chefia ou a gerência decidem o prazo.");
      }
      if (!linha.prazo) throw new Error("A tarefa não tem prazo.");

      const { diaSemExpediente, textoDoPrazoMantido } = await import("@/lib/prazo-sem-expediente");
      const dia = diaEmBrasilia(linha.prazo);
      const sem = diaSemExpediente(dia);
      if (!sem) throw new Error("O prazo já está num dia útil.");

      const texto = textoDoPrazoMantido(dia, sem);
      const { registrarNoHistorico } = await import("@/lib/historico.server");
      await registrarNoHistorico(d.id, eu, [{ tipo: "editada", texto }]);
      return { texto };
    }),
  );

/**
 * Grava a tarefa — cria ou atualiza — com tudo que decorre dela: conclusão e
 * pontos, avisos, histórico, satélites da próxima ocorrência e etiquetas do
 * projeto. Devolve `null` quando era a próxima ocorrência e ela já existia.
 *
 * @param podeConteudo  Título, descrição, pontos e "exigir comprovante" valem
 *                      o que veio; sem permissão, fica o que o banco já tinha.
 * @param criador       Só na tarefa nova: quem fica como `criado_por`, quando
 *                      não é quem grava. Só o servidor passa (a próxima
 *                      ocorrência herda o criador da série); nunca vem da tela.
 *                      O histórico e os avisos continuam no nome de quem gravou.
 * @param serieId       Só na próxima ocorrência: a série dela. Também só do
 *                      servidor: um id vindo da tela abriria, pelo histórico,
 *                      os anexos e comentários de uma tarefa alheia.
 */
async function gravarNoBanco(
  eu: number,
  d: EntradaTarefa,
  podeConteudo: boolean,
  criador?: number,
  serieId?: string,
): Promise<{ id: string; nova: boolean; concluiu: boolean; historicoMudou: boolean } | null> {
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();

  const req = pool
    .request()
    .input("pode_conteudo", sql.Bit, podeConteudo)
    .input("id", sql.UniqueIdentifier, d.id)
    .input("titulo", sql.NVarChar, d.titulo)
    .input("descricao", sql.NVarChar(sql.MAX), d.descricao)
    .input("setor", sql.NVarChar, d.setor)
    .input("responsavel", sql.Int, d.responsavelId)
    .input("projeto", sql.UniqueIdentifier, d.projetoId)
    .input("frequencia", sql.NVarChar, d.frequencia)
    .input("situacao", sql.NVarChar, d.situacao)
    .input("prioridade", sql.NVarChar, d.prioridade)
    .input("pontos", sql.Int, d.pontos)
    .input("prazo", sql.DateTimeOffset, d.prazo)
    // Texto, pelo mesmo motivo da data real: um TIME vindo do JS passaria pelo fuso.
    .input("horario", sql.NVarChar(5), d.horario)
    .input("inicio", sql.DateTimeOffset, d.inicio ?? null)
    .input("mexe_inicio", sql.Bit, d.mexeNoInicio === true)
    .input("recorrente", sql.Bit, d.recorrente)
    .input("recorre_ate", sql.DateTimeOffset, d.recorreAte)
    .input("dia_do_mes", sql.SmallInt, d.diaDoMes)
    .input("manter_historico", sql.Bit, d.manterHistorico === true)
    .input("mexe_historico", sql.Bit, d.manterHistorico !== undefined)
    .input("serie", sql.UniqueIdentifier, serieId ?? null)
    .input("minutos", sql.Int, d.minutosEstimados)
    .input("comprovante", sql.Bit, d.exigeComprovante)
    .input("no_pack", sql.Bit, d.noPack)
    .input("ordem", sql.Int, d.ordem)
    .input("origem", sql.NVarChar(500), d.origem)
    // Texto, convertido no SQL: um DATE vindo de Date do JS passaria pelo fuso.
    .input("data_real", sql.NVarChar(10), d.dataReal)
    .input("nasce_em", sql.DateTimeOffset, d.nasceEm)
    .input("anterior", sql.UniqueIdentifier, d.anteriorId)
    .input("por", sql.Int, eu)
    .input("criador", sql.Int, criador ?? eu)
    /* Último dia útil antes de hoje (Brasília): a conclusão de hoje é no prazo
       se o DIA do prazo vem depois dele — ver `dias-uteis.ts`. */
    .input("ultimo_dia_util", sql.VarChar(10), ultimoDiaUtilAntesDeHoje());

  /* `concluida_em` é derivado da situação, não recebido.
         Se viesse do cliente, uma tarefa poderia ser marcada como concluída
         ontem por quem a concluiu agora — e o placar do mês passaria a depender
         de um valor que o navegador escolhe.

         O `OUTPUT ... INTO @efeito` é o que torna o resto possível. Ele guarda,
         numa tabela em memória, o antes e o depois da linha que acabou de
         mudar. Sem ele não dá para saber que ESTA gravação foi a que concluiu a
         tarefa — só que ela está concluída agora, o que é diferente: salvar uma
         tarefa já concluída pontuaria de novo, a cada clique.

         O bloco de baixo então usa esse antes-e-depois para escrever a conclusão
         e os avisos. Tudo num comando só: ou a tarefa muda e a pontuação existe,
         ou nada aconteceu.

         A data de finalização informada (`data_real_de_conclusao`) é outra
         coisa e mora em outra coluna: o dia em que o trabalho de fato acabou,
         para quem esqueceu de marcar na hora. A Timeline mostra essa data, mas
         conclusão, prazo e pontos continuam pelo clique — decisão do usuário
         em 24/09/2026, enquanto o placar é revisto. */
  const gravacao = req.query(
    `/* Só com a tarefa concluída, e nunca no futuro — o "hoje" é o de
            Brasília, não o do relógio de quem mandou. */
         DECLARE @dia_real DATE = CASE
           WHEN @situacao = 'concluida'
            AND TRY_CONVERT(DATE, @data_real, 23)
                <= CAST(SYSDATETIMEOFFSET() AT TIME ZONE N'E. South America Standard Time' AS DATE)
           THEN TRY_CONVERT(DATE, @data_real, 23) END;

         /* Com horário escolhido, o prazo vence nessa hora do dia dele, em
            Brasília. Acertado aqui, e não só na tela, porque nem todo caminho
            que mexe no prazo sabe do horário: "adiar para amanhã" pelo menu
            manda o dia seguinte às 23:59, e a próxima ocorrência da recorrente
            leva a hora da anterior. Sem prazo, não há horário.

            Gravado em +00:00, como todo prazo do banco: há leitura que conta
            com isso (ver dataBr, na integração do Telegram). */
         DECLARE @hora TIME(0) = CASE WHEN @prazo IS NOT NULL
                                      THEN TRY_CONVERT(TIME(0), @horario) END;
         IF @hora IS NOT NULL
           SET @prazo = SWITCHOFFSET(
                          DATEADD(MINUTE, DATEDIFF(MINUTE, CAST('00:00' AS TIME(0)), @hora),
                            CAST(CAST(@prazo AT TIME ZONE N'E. South America Standard Time' AS DATE)
                                 AS DATETIME2(3)))
                          AT TIME ZONE N'E. South America Standard Time',
                          '+00:00');

         /* Comprovante: a tarefa que o exige só conclui com anexo, nela ou num
            comentário. A tela já barrava, mas a tela não é a fechadura — e a
            regra tem de valer por qualquer caminho. Só na tarefa que existe e
            ainda não estava concluída: a criada agora recebe os anexos depois
            de existir. Antes de qualquer escrita, então nada fica pela metade. */
         IF @situacao = N'concluida'
            AND EXISTS (SELECT 1 FROM gestor.tarefas x
                         WHERE x.id = @id AND x.concluida_em IS NULL
                           AND (CASE WHEN @pode_conteudo = 1 THEN @comprovante
                                     ELSE x.exige_comprovante END) = 1)
            AND NOT EXISTS (SELECT 1 FROM gestor.anexos a
                             WHERE a.dono_tipo = 'tarefa' AND a.dono_id = @id)
            AND NOT EXISTS (SELECT 1 FROM gestor.anexos a
                              JOIN gestor.comentarios c ON c.id = a.dono_id
                             WHERE a.dono_tipo = 'comentario' AND c.tarefa_id = @id)
         BEGIN
           ;THROW 50010, N'Essa tarefa exige comprovante: anexe um arquivo antes de concluir.', 1;
         END

         DECLARE @efeito TABLE (
           tarefa             UNIQUEIDENTIFIER,
           criador            INT,
           nova               BIT,
           responsavel_antes  INT,
           responsavel_depois INT,
           situacao_antes     NVARCHAR(12),
           situacao_depois    NVARCHAR(12),
           concluida_antes    DATETIMEOFFSET(3),
           concluida_depois   DATETIMEOFFSET(3),
           titulo             NVARCHAR(200),
           pontos             INT,
           prioridade         NVARCHAR(10),
           prazo_antes        DATETIMEOFFSET(3),
           prazo              DATETIMEOFFSET(3),
           no_pack            BIT,
           dia_real_antes     DATE,
           dia_real_depois    DATE,
           titulo_antes       NVARCHAR(200),
           prioridade_antes   NVARCHAR(10),
           recorrente_antes   BIT,
           recorrente         BIT,
           no_pack_antes      BIT,
           inicio_antes       DATETIMEOFFSET(3),
           inicio             DATETIMEOFFSET(3),
           historico_antes    BIT,
           historico_depois   BIT
         );

         IF @id IS NOT NULL AND EXISTS (SELECT 1 FROM gestor.tarefas WHERE id=@id)
         BEGIN
           /* Título, descrição, pontos e comprovante: só com @pode_conteudo.
              Sem ela, a coluna fica com o que tinha — a gravação segue, para
              quem só mudou a situação ou o prazo não receber erro. */
           UPDATE gestor.tarefas
              SET titulo = CASE WHEN @pode_conteudo = 1 THEN @titulo ELSE titulo END,
                  descricao = CASE WHEN @pode_conteudo = 1 THEN @descricao ELSE descricao END,
                  setor=@setor,
                  responsavel_id=@responsavel, projeto_id=@projeto,
                  frequencia=@frequencia, situacao=@situacao, prioridade=@prioridade,
                  pontos = CASE WHEN @pode_conteudo = 1 THEN @pontos ELSE pontos END,
                  prazo=@prazo, horario=@hora, recorrente=@recorrente,
                  /* Só quem manda o início mexe nele (ver EntradaTarefa.inicio). */
                  inicio = CASE WHEN @mexe_inicio = 1 THEN @inicio ELSE inicio END,
                  recorre_ate=@recorre_ate, dia_do_mes=@dia_do_mes,
                  /* Quem mexe no conteúdo, ou o responsável: abre o histórico
                     da série a quem vê a tarefa. */
                  manter_historico = CASE
                    WHEN @mexe_historico = 1 AND (@pode_conteudo = 1 OR responsavel_id = @por)
                      THEN @manter_historico ELSE manter_historico END,
                  minutos_estimados=@minutos,
                  exige_comprovante = CASE WHEN @pode_conteudo = 1 THEN @comprovante
                                           ELSE exige_comprovante END,
                  no_pack=@no_pack, ordem=@ordem,
                  data_real_de_conclusao=@dia_real,
                  concluida_em = CASE
                    WHEN @situacao = 'concluida' AND concluida_em IS NULL
                      THEN SYSDATETIMEOFFSET()
                    WHEN @situacao <> 'concluida' THEN NULL
                    ELSE concluida_em END
           OUTPUT inserted.id, inserted.criado_por, CAST(0 AS BIT),
                  deleted.responsavel_id, inserted.responsavel_id,
                  deleted.situacao, inserted.situacao,
                  deleted.concluida_em, inserted.concluida_em,
                  inserted.titulo, inserted.pontos, inserted.prioridade,
                  deleted.prazo, inserted.prazo,
                  inserted.no_pack,
                  deleted.data_real_de_conclusao, inserted.data_real_de_conclusao,
                  deleted.titulo, deleted.prioridade,
                  deleted.recorrente, inserted.recorrente, deleted.no_pack,
                  deleted.inicio, inserted.inicio,
                  deleted.manter_historico, inserted.manter_historico
             INTO @efeito (tarefa, criador, nova,
                           responsavel_antes, responsavel_depois,
                           situacao_antes, situacao_depois,
                           concluida_antes, concluida_depois,
                           titulo, pontos, prioridade,
                           prazo_antes, prazo,
                           no_pack,
                           dia_real_antes, dia_real_depois,
                           titulo_antes, prioridade_antes,
                           recorrente_antes, recorrente, no_pack_antes,
                           inicio_antes, inicio,
                           historico_antes, historico_depois)
            WHERE id=@id;
         END
         ELSE
         BEGIN
           /* A próxima ocorrência de uma recorrente nasce no dia dela (@nasce_em,
              "amanhã à meia-noite"): é gravada agora, junto com a conclusão, mas
              com criada_em no futuro — e toda leitura filtra criada_em <= agora.
              Antes ela aparecia em "A fazer" no mesmo instante, com o prazo de
              amanhã, e concluir essa gerava a de depois de amanhã: em minutos a
              pessoa tinha concluído a semana inteira.

              E não entra duas vezes. Mesmo título, responsável e prazo, ainda
              ativa, é a mesma ocorrência — a do clique duplo, ou a de quem
              concluiu, reabriu noutra aba e concluiu de novo. O UPDLOCK e o
              HOLDLOCK fazem a conferência e a inserção valerem juntas: duas
              gravações simultâneas não passam as duas pelo "ainda não existe". */
           INSERT INTO gestor.tarefas
             (id, titulo, descricao, setor, criado_por, responsavel_id, projeto_id,
              frequencia, situacao, prioridade, pontos, prazo, horario, inicio, recorrente,
              recorre_ate, dia_do_mes, minutos_estimados, exige_comprovante,
              no_pack, ordem, concluida_em, data_real_de_conclusao, criada_em,
              manter_historico, serie_id)
           OUTPUT inserted.id, inserted.criado_por, CAST(1 AS BIT),
                  CAST(NULL AS INT), inserted.responsavel_id,
                  CAST(NULL AS NVARCHAR(12)), inserted.situacao,
                  CAST(NULL AS DATETIMEOFFSET(3)), inserted.concluida_em,
                  inserted.titulo, inserted.pontos, inserted.prioridade,
                  CAST(NULL AS DATETIMEOFFSET(3)), inserted.prazo,
                  inserted.no_pack,
                  CAST(NULL AS DATE), inserted.data_real_de_conclusao
             INTO @efeito (tarefa, criador, nova,
                           responsavel_antes, responsavel_depois,
                           situacao_antes, situacao_depois,
                           concluida_antes, concluida_depois,
                           titulo, pontos, prioridade,
                           prazo_antes, prazo,
                           no_pack,
                           dia_real_antes, dia_real_depois)
           SELECT COALESCE(@id, NEWID()), @titulo, @descricao, @setor, @criador, @responsavel, @projeto,
                  @frequencia, @situacao, @prioridade, @pontos, @prazo, @hora, @inicio, @recorrente,
                  @recorre_ate, @dia_do_mes, @minutos, @comprovante,
                  @no_pack, @ordem,
                  CASE WHEN @situacao = 'concluida' THEN SYSDATETIMEOFFSET() ELSE NULL END,
                  @dia_real,
                  COALESCE(@nasce_em, SYSDATETIMEOFFSET()),
                  @manter_historico, @serie
            WHERE NOT EXISTS (
                    SELECT 1 FROM gestor.tarefas x WITH (UPDLOCK, HOLDLOCK)
                     WHERE @nasce_em IS NOT NULL
                       AND x.recorrente = 1
                       AND x.titulo = @titulo AND x.responsavel_id = @responsavel
                       AND x.prazo = @prazo AND x.arquivada_em IS NULL);
         END

         /* Reabriu: a próxima ocorrência que ainda não nasceu sai junto.
            Ela foi gravada pela conclusão que acabou de ser desfeita; se ficasse,
            apareceria amanhã ao lado da que a nova conclusão vai gerar. */
         UPDATE f
            SET arquivada_em = SYSDATETIMEOFFSET()
           FROM gestor.tarefas f
           JOIN @efeito e
             ON f.titulo = e.titulo
            AND f.responsavel_id IN (e.responsavel_antes, e.responsavel_depois)
          WHERE e.concluida_antes IS NOT NULL AND e.concluida_depois IS NULL
            AND f.id <> e.tarefa
            AND f.recorrente = 1
            AND f.arquivada_em IS NULL
            AND f.criada_em > SYSDATETIMEOFFSET();

         /* A conclusão, quando a tarefa ACABOU de ser concluída.
            A fórmula é a mesma que a tela usava (computeScore): os pontos da
            tarefa, 10% a mais no prazo, 20% a menos com atraso. Ela mudou de
            lado porque estava do lado errado — quem ganha ponto não pode ser
            quem conta o ponto.

            Sem prazo é neutra (decisão do usuário, 25/09/2026): pontos cheios,
            sem os 10% de quem cumpre prazo — senão não ter prazo valeria mais
            que ter — e nunca conta como atraso. */
         /* No prazo: concluir até o fim do DIA ÚTIL do prazo em Brasília. O
            horário é o plano do dia, não a hora em que o compromisso se perde
            (07/10/2026 no pack, 13/10/2026 em todas), e prazo em feriado ou
            fim de semana vale até o próximo dia útil. A conclusão é hoje: no
            prazo se o dia do prazo vem depois do último dia útil antes de
            hoje. A tela faz a mesma conta em venceEm (prazo.ts). */
         INSERT INTO gestor.conclusoes
           (tarefa_id, pessoa_id, pontos, prioridade, no_prazo, em)
         SELECT e.tarefa, e.responsavel_depois,
                CAST(ROUND(e.pontos * CASE WHEN e.prazo IS NULL THEN 1.0
                                           WHEN np.no_prazo = 1 THEN 1.1
                                           ELSE 0.8 END, 0) AS INT),
                e.prioridade,
                CASE WHEN e.prazo IS NULL OR np.no_prazo = 1 THEN 1 ELSE 0 END,
                e.concluida_depois
           FROM @efeito e
          CROSS APPLY (SELECT CASE
                         WHEN CAST(e.prazo AT TIME ZONE N'E. South America Standard Time' AS DATE)
                              > CAST(@ultimo_dia_util AS DATE)
                         THEN 1 ELSE 0 END AS no_prazo) np
          WHERE e.concluida_depois IS NOT NULL AND e.concluida_antes IS NULL;

         /* E some quando a tarefa volta atrás — o desfazer, ou o card arrastado
            de volta para "andamento". A pontuação acompanha concluida_em: as
            duas viram nulas juntas, e nunca sobra um ponto de uma conclusão que
            deixou de existir. */
         DELETE c
           FROM gestor.conclusoes c
           JOIN @efeito e ON e.tarefa = c.tarefa_id
          WHERE e.concluida_depois IS NULL AND e.concluida_antes IS NOT NULL;

         /* Avisos derivados: nascem do fato, não de um pedido do navegador.
            Este é o que faz a delegação chegar em quem recebeu.

            O no_pack = 0 é o que evita a avalanche. Um pack são oito, dez
            tarefas atribuídas de uma vez; sem esta linha, quem recebe o pack de
            segunda-feira encontraria dez linhas iguais na sineta. O pack avisa
            uma vez, por fora, com o resumo.

            A ocorrência que ainda não nasceu também não avisa: seria um aviso de
            uma tarefa que a pessoa não consegue abrir até amanhã. */
         INSERT INTO gestor.notificacoes
           (destinatario_id, de_pessoa_id, tipo, titulo, descricao, tarefa_id)
         SELECT e.responsavel_depois, @por, 'atribuida',
                CASE WHEN e.responsavel_antes IS NULL
                     THEN N'Nova tarefa' ELSE N'Tarefa atribuída a você' END,
                e.titulo, e.tarefa
           FROM @efeito e
          WHERE e.responsavel_depois <> @por
            AND e.no_pack = 0
            AND @nasce_em IS NULL
            AND (e.responsavel_antes IS NULL
                 OR e.responsavel_antes <> e.responsavel_depois);

         /* E quem pediu a tarefa fica sabendo que ela saiu. */
         INSERT INTO gestor.notificacoes
           (destinatario_id, de_pessoa_id, tipo, titulo, descricao, tarefa_id)
         SELECT e.criador, @por, 'concluida', N'Tarefa concluída', e.titulo, e.tarefa
           FROM @efeito e
          WHERE e.concluida_depois IS NOT NULL AND e.concluida_antes IS NULL
            AND e.criador <> @por;

         /* O histórico, a partir do mesmo antes-e-depois.
            Mora aqui porque todo caminho que muda a tarefa passa por aqui:
            arrastar o cartão, concluir pelo círculo, adiar pelo menu, desfazer,
            transferir o pack, salvar o painel. Quando era o navegador que
            anotava, cada caminho precisava lembrar de anotar — e mais da metade
            esquecia. Aqui só vira linha o que de fato mudou nesta gravação:
            arrastar grava a coluna inteira, mas só o cartão arrastado mudou de
            situação.

            O prazo é escrito no horário de Brasília. O navegador usava a data
            em UTC, e prazo às 23:59 aparecia como o dia seguinte. Quando só a
            hora muda, o texto diz a hora — antes, "Adiar +1 hora" virava "mudou
            o prazo de 22/09 para 22/09".

            Cada linha sai 1ms depois da anterior. Todas nasceriam no mesmo
            instante, e a Timeline, que ordena pelo horário, poderia mostrar
            "concluiu" antes de "criou".

            TRY/CATCH: é registro de apoio. Uma falha aqui não pode virar "não
            foi possível salvar" numa tarefa que já foi salva. */
         BEGIN TRY
           DECLARE @fuso SYSNAME = N'E. South America Standard Time';

           INSERT INTO gestor.historico_da_tarefa (tarefa_id, autor_id, tipo, texto, em)
           SELECT e.tarefa, @por, h.tipo, LEFT(h.texto, 500),
                  DATEADD(MILLISECOND, h.ordem, SYSDATETIMEOFFSET())
             FROM @efeito e
            CROSS APPLY (SELECT e.prazo_antes AT TIME ZONE @fuso AS antes,
                                e.prazo AT TIME ZONE @fuso AS depois) p
            CROSS APPLY (SELECT CONVERT(NVARCHAR(5), p.antes, 103) AS dia_antes,
                                CONVERT(NVARCHAR(5), CAST(p.antes AS TIME), 108) AS hora_antes,
                                CONVERT(NVARCHAR(5), p.depois, 103) AS dia_depois,
                                CONVERT(NVARCHAR(5), CAST(p.depois AS TIME), 108) AS hora_depois) f
            CROSS APPLY (SELECT CAST(e.inicio_antes AT TIME ZONE @fuso AS DATE) AS antes,
                                CAST(e.inicio AT TIME ZONE @fuso AS DATE) AS depois) i
            CROSS APPLY (
              SELECT 0 AS ordem, N'criada' AS tipo,
                     ISNULL(@origem, N'criou esta tarefa') AS texto
               WHERE e.nova = 1
              UNION ALL
              /* Na criação também, quando é para outra pessoa: é o que mostra
                 que a tarefa foi delegada. Tarefa de pack que muda de dono
                 depois de criada é o pack sendo transferido. */
              SELECT 1, N'atribuicao',
                     CASE WHEN e.nova = 0 AND e.no_pack = 1
                          THEN N'transferiu para o pack de '
                          ELSE N'atribuiu para ' END
                     + N'{pessoa:' + CAST(e.responsavel_depois AS NVARCHAR(12)) + N'}'
               WHERE (e.nova = 0 AND e.responsavel_antes <> e.responsavel_depois)
                  OR (e.nova = 1 AND e.responsavel_depois <> @por)
              UNION ALL
              SELECT 2, N'editada',
                     CASE
                       WHEN CAST(p.antes AS DATE) = CAST(p.depois AS DATE)
                         THEN N'mudou o horário do prazo de ' + f.hora_antes
                              + N' para ' + f.hora_depois
                       WHEN f.hora_antes = f.hora_depois
                         THEN N'mudou o prazo de ' + f.dia_antes + N' para ' + f.dia_depois
                       ELSE N'mudou o prazo de ' + f.dia_antes + N' ' + f.hora_antes
                            + N' para ' + f.dia_depois + N' ' + f.hora_depois
                     END
               WHERE e.nova = 0 AND e.prazo_antes <> e.prazo
                 AND (CAST(p.antes AS DATE) <> CAST(p.depois AS DATE)
                      OR f.hora_antes <> f.hora_depois)
              UNION ALL
              /* Tirar ou pôr o prazo. A linha de cima não pega nenhum dos dois
                 (comparar com nulo não dá verdadeiro), e o texto dela, montado
                 com um lado nulo, sairia nulo — e a coluna não aceita. */
              SELECT 2, N'editada',
                     CASE WHEN e.prazo IS NULL
                          THEN N'removeu o prazo, que era ' + f.dia_antes
                          ELSE N'definiu o prazo para ' + f.dia_depois END
               WHERE e.nova = 0
                 AND ((e.prazo_antes IS NULL AND e.prazo IS NOT NULL)
                      OR (e.prazo_antes IS NOT NULL AND e.prazo IS NULL))
              UNION ALL
              /* A conclusão tem linha própria, e é a única: "mudou o status
                 para Concluída" e "concluiu" diziam a mesma coisa duas vezes. */
              SELECT 3, N'status',
                     CASE WHEN e.situacao_antes = N'concluida'
                          THEN N'reabriu a tarefa, que voltou para '
                          ELSE N'mudou o status para ' END
                     + CASE e.situacao_depois WHEN N'pendente' THEN N'A fazer'
                                              WHEN N'andamento' THEN N'Em andamento'
                                              ELSE e.situacao_depois END
               WHERE e.nova = 0 AND e.situacao_antes <> e.situacao_depois
                 AND e.situacao_depois <> N'concluida'
              UNION ALL
              SELECT 4, N'concluida',
                     CASE WHEN e.prazo IS NULL THEN N'concluiu a tarefa'
                          WHEN CAST(e.prazo AT TIME ZONE @fuso AS DATE) > CAST(@ultimo_dia_util AS DATE)
                          THEN N'concluiu a tarefa no prazo'
                          ELSE N'concluiu a tarefa com atraso' END
                     /* Marcada hoje, terminada antes: a data que importa vai
                        junto, e a Timeline deixa de dizer só o dia do clique. */
                     + CASE WHEN e.dia_real_depois IS NOT NULL
                             AND e.dia_real_depois <> CAST(e.concluida_depois AT TIME ZONE @fuso AS DATE)
                            THEN N' · finalizada de fato em '
                                 + CONVERT(NVARCHAR(10), e.dia_real_depois, 103)
                            ELSE N'' END
               WHERE e.concluida_depois IS NOT NULL AND e.concluida_antes IS NULL
              UNION ALL
              /* A data de finalização informada ou corrigida depois, com a
                 tarefa já concluída. Linha própria porque não é conclusão
                 nova: nada muda no placar, só o registro de quando acabou. */
              SELECT 5, N'editada',
                     CASE WHEN e.dia_real_depois IS NULL
                          THEN N'removeu a data de finalização informada'
                          ELSE N'informou que a tarefa foi finalizada em '
                               + CONVERT(NVARCHAR(10), e.dia_real_depois, 103) END
               WHERE e.concluida_antes IS NOT NULL AND e.concluida_depois IS NOT NULL
                 AND (e.dia_real_antes <> e.dia_real_depois
                      OR (e.dia_real_antes IS NULL AND e.dia_real_depois IS NOT NULL)
                      OR (e.dia_real_antes IS NOT NULL AND e.dia_real_depois IS NULL))
              UNION ALL
              /* O que antes não deixava rastro (09/11/2026): o texto, a prioridade, a repetição
                 e entrar ou sair do pack. Editar o item do pack na própria linha passou a mexer
                 em tudo isso. O texto compara em binário: trocar só a caixa também é mudança. */
              SELECT 6, N'editada',
                     N'mudou o texto de "' + e.titulo_antes + N'" para "' + e.titulo + N'"'
               WHERE e.nova = 0
                 AND e.titulo_antes COLLATE Latin1_General_BIN2 <> e.titulo COLLATE Latin1_General_BIN2
              UNION ALL
              SELECT 7, N'editada',
                     N'mudou a prioridade de '
                     + CASE e.prioridade_antes WHEN N'alta' THEN N'Alta'
                                               WHEN N'baixa' THEN N'Baixa' ELSE N'Média' END
                     + N' para '
                     + CASE e.prioridade WHEN N'alta' THEN N'Alta'
                                         WHEN N'baixa' THEN N'Baixa' ELSE N'Média' END
               WHERE e.nova = 0 AND e.prioridade_antes <> e.prioridade
              UNION ALL
              SELECT 8, N'editada',
                     CASE WHEN e.recorrente = 1 THEN N'passou a repetir'
                          ELSE N'deixou de repetir' END
               WHERE e.nova = 0 AND e.recorrente_antes <> e.recorrente
              UNION ALL
              SELECT 9, N'editada',
                     CASE WHEN e.no_pack = 1 THEN N'pôs a tarefa no pack'
                          ELSE N'tirou a tarefa do pack' END
               WHERE e.nova = 0 AND e.no_pack_antes <> e.no_pack
              UNION ALL
              /* O início do Gantt (17/11/2026), pelo dia de Brasília: arrastar a barra muda o
                 início e o prazo juntos, e a Timeline conta os dois. Tirar ou pôr tem linha
                 própria pelo mesmo motivo do prazo (comparar com nulo não dá verdadeiro). */
              SELECT 10, N'editada',
                     N'mudou o início de ' + CONVERT(NVARCHAR(5), i.antes, 103)
                     + N' para ' + CONVERT(NVARCHAR(5), i.depois, 103)
               WHERE e.nova = 0 AND i.antes <> i.depois
              UNION ALL
              SELECT 10, N'editada',
                     CASE WHEN i.depois IS NULL
                          THEN N'removeu o início, que era ' + CONVERT(NVARCHAR(5), i.antes, 103)
                          ELSE N'definiu o início para ' + CONVERT(NVARCHAR(5), i.depois, 103) END
               WHERE e.nova = 0
                 AND ((i.antes IS NULL AND i.depois IS NOT NULL)
                      OR (i.antes IS NOT NULL AND i.depois IS NULL))
              UNION ALL
              SELECT 11, N'editada',
                     CASE WHEN e.historico_depois = 1
                          THEN N'passou a manter o histórico das vezes anteriores'
                          ELSE N'deixou de manter o histórico das vezes anteriores' END
               WHERE e.nova = 0 AND e.historico_antes <> e.historico_depois
            ) h;
         END TRY
         BEGIN CATCH
           DECLARE @falha_no_historico NVARCHAR(4000) = ERROR_MESSAGE();
         END CATCH

         /* O item do pack editado por OUTRA pessoa (09/11/2026): quem o recebe fica sabendo, e
            a tela dela relê na hora (o tipo 'atribuida' é um dos que disparam a releitura).
            Só avisa quando:
              - o item JÁ estava no pack (no_pack antes e depois) e não é a ocorrência de amanhã,
                que ainda nem nasceu;
              - o dono é o mesmo antes e depois, e não é quem gravou (editar o seu não avisa a si
                mesmo; transferir o pack tem o aviso próprio);
              - a situação não mudou (concluir tem o aviso de conclusão);
              - mudou o texto, a prioridade, a repetição ou o horário/dia do prazo.
            O prazo compara dia e HH:mm em Brasília, como o histórico, porque o prazo vai e volta
            pela tela com o horário acertado no SQL.
            TRY/CATCH: é aviso de apoio, e uma falha aqui não pode virar "não foi possível salvar"
            numa tarefa que já foi salva. */
         BEGIN TRY
           INSERT INTO gestor.notificacoes
             (destinatario_id, de_pessoa_id, tipo, titulo, descricao, tarefa_id)
           SELECT e.responsavel_depois, @por, 'atribuida', N'Seu pack foi editado',
                  e.titulo, e.tarefa
             FROM @efeito e
            CROSS APPLY (SELECT e.prazo_antes AT TIME ZONE @fuso AS antes,
                                e.prazo AT TIME ZONE @fuso AS depois) p
            WHERE e.nova = 0 AND @nasce_em IS NULL
              AND e.no_pack_antes = 1 AND e.no_pack = 1
              AND e.responsavel_antes = e.responsavel_depois
              AND e.responsavel_depois <> @por
              AND e.situacao_antes = e.situacao_depois
              AND (e.titulo_antes COLLATE Latin1_General_BIN2 <> e.titulo COLLATE Latin1_General_BIN2
                   OR e.prioridade_antes <> e.prioridade
                   OR e.recorrente_antes <> e.recorrente
                   OR CAST(p.antes AS DATE) <> CAST(p.depois AS DATE)
                   OR CONVERT(NVARCHAR(5), CAST(p.antes AS TIME), 108)
                      <> CONVERT(NVARCHAR(5), CAST(p.depois AS TIME), 108));
         END TRY
         BEGIN CATCH
           DECLARE @falha_no_aviso NVARCHAR(4000) = ERROR_MESSAGE();
         END CATCH

         /* A próxima ocorrência leva da anterior o que mora fora desta tabela:
            os dias da semana, as etiquetas, as menções e o checklist, este
            desmarcado. A tela só conhece essas listas se a tarefa foi aberta,
            e o compromisso do pack é concluído sem abrir — a ocorrência nova
            nascia sem os dias, e "segunda a sexta" virava "a cada sete dias"
            já na volta seguinte.

            Só completa o que a nova ainda não tem. Quando a tela conhece as
            listas, ela as manda logo depois (salvarSatelites), e elas
            substituem estas. Mesmo TRY/CATCH do histórico: é complemento, não
            pode virar "não foi possível salvar".

            O id da anterior vem da tela, então é conferido: tem de ser a mesma
            tarefa — título e responsável iguais. Sem isso, qualquer id de
            tarefa alheia copiaria o checklist dela para uma tarefa minha. */
         BEGIN TRY
           IF @anterior IS NOT NULL AND @nasce_em IS NOT NULL
              AND EXISTS (SELECT 1 FROM gestor.tarefas a
                            JOIN @efeito e ON e.nova = 1
                                          AND a.titulo = e.titulo
                                          AND a.responsavel_id = e.responsavel_depois
                           WHERE a.id = @anterior)
           BEGIN
             INSERT INTO gestor.dias_de_recorrencia (tarefa_id, dia_da_semana)
             SELECT e.tarefa, d.dia_da_semana
               FROM @efeito e
               JOIN gestor.dias_de_recorrencia d ON d.tarefa_id = @anterior
              WHERE e.nova = 1
                AND NOT EXISTS (SELECT 1 FROM gestor.dias_de_recorrencia x
                                 WHERE x.tarefa_id = e.tarefa);

             INSERT INTO gestor.tarefa_etiquetas (tarefa_id, etiqueta_id)
             SELECT e.tarefa, te.etiqueta_id
               FROM @efeito e
               JOIN gestor.tarefa_etiquetas te ON te.tarefa_id = @anterior
              WHERE e.nova = 1
                AND NOT EXISTS (SELECT 1 FROM gestor.tarefa_etiquetas x
                                 WHERE x.tarefa_id = e.tarefa AND x.etiqueta_id = te.etiqueta_id);

             INSERT INTO gestor.mencoes (tarefa_id, pessoa_id)
             SELECT e.tarefa, m.pessoa_id
               FROM @efeito e
               JOIN gestor.mencoes m ON m.tarefa_id = @anterior
              WHERE e.nova = 1
                AND NOT EXISTS (SELECT 1 FROM gestor.mencoes x
                                 WHERE x.tarefa_id = e.tarefa AND x.pessoa_id = m.pessoa_id);

             INSERT INTO gestor.itens_de_checklist (tarefa_id, texto, feito, ordem)
             SELECT e.tarefa, c.texto, 0, c.ordem
               FROM @efeito e
               JOIN gestor.itens_de_checklist c ON c.tarefa_id = @anterior
              -- Só os itens fixos: o "só desta vez" fica na ocorrência dele.
              WHERE e.nova = 1 AND c.so_desta_vez = 0
                AND NOT EXISTS (SELECT 1 FROM gestor.itens_de_checklist x
                                 WHERE x.tarefa_id = e.tarefa);
           END
         END TRY
         BEGIN CATCH
           DECLARE @falha_na_copia NVARCHAR(4000) = ERROR_MESSAGE();
         END CATCH

         /* As etiquetas do projeto: toda subtarefa carrega "projeto" e o nome
            dele, cortado no tamanho da coluna. Mesma regra de
            etiquetasDoProjeto, do lado que não depende de a tela lembrar.

            Aqui porque toda gravação passa por aqui — inclusive a que não
            manda satélites (tarefa ainda não aberta), que é a que conserta as
            subtarefas antigas que ficaram sem uma das duas. Só acrescenta o que
            falta; nunca tira nada.

            TRY/CATCH pelo mesmo motivo do histórico. Se duas gravações criarem
            a mesma etiqueta nova no mesmo instante, a segunda bate no UNIQUE do
            nome — e isso não pode virar "não foi possível salvar". A próxima
            gravação, ou salvarSatelites logo em seguida, completa. */
         BEGIN TRY
           IF @projeto IS NOT NULL
           BEGIN
             DECLARE @etiquetas_do_projeto TABLE (nome NVARCHAR(40));
             INSERT INTO @etiquetas_do_projeto (nome)
             SELECT DISTINCT v.nome
               FROM gestor.projetos p
              CROSS APPLY (VALUES (CAST(N'projeto' AS NVARCHAR(40))),
                                  (RTRIM(LEFT(LTRIM(RTRIM(p.nome)), 40)))) v(nome)
              WHERE p.id = @projeto AND v.nome <> N'';

             INSERT INTO gestor.etiquetas (nome, criada_por)
             SELECT x.nome, @por FROM @etiquetas_do_projeto x
              WHERE NOT EXISTS (SELECT 1 FROM gestor.etiquetas g WHERE g.nome = x.nome);

             INSERT INTO gestor.tarefa_etiquetas (tarefa_id, etiqueta_id)
             SELECT DISTINCT e.tarefa, g.id
               FROM @efeito e
              CROSS JOIN @etiquetas_do_projeto x
               JOIN gestor.etiquetas g ON g.nome = x.nome
              WHERE NOT EXISTS (SELECT 1 FROM gestor.tarefa_etiquetas te
                                 WHERE te.tarefa_id = e.tarefa AND te.etiqueta_id = g.id);
           END
         END TRY
         BEGIN CATCH
           DECLARE @falha_nas_etiquetas NVARCHAR(4000) = ERROR_MESSAGE();
         END CATCH

         /* concluiu: foi ESTA gravação que concluiu a tarefa — é o que manda
            criar a próxima ocorrência, ver criarProximaOcorrencia. */
         SELECT tarefa AS id, nova,
                CAST(CASE WHEN concluida_depois IS NOT NULL AND concluida_antes IS NULL
                          THEN 1 ELSE 0 END AS BIT) AS concluiu,
                CAST(CASE WHEN historico_antes <> historico_depois
                          THEN 1 ELSE 0 END AS BIT) AS historico_mudou
           FROM @efeito;`,
  );
  /* No log do servidor, com a tarefa e quem gravava. O motivo também chega
         ao aviso na tela, mas lá fica no computador de quem clicou. */
  const r = await gravacao.catch((e: unknown) => {
    console.error("[tarefas] gravação falhou:", {
      tarefa: d.id,
      por: eu,
      erro: (e as Error)?.message,
    });
    throw e;
  });

  const linha = r.recordset[0] as
    { id: string; nova: boolean; concluiu: boolean; historico_mudou: boolean } | undefined;
  if (!linha) return null;
  return {
    id: linha.id,
    nova: !!linha.nova,
    concluiu: !!linha.concluiu,
    historicoMudou: !!linha.historico_mudou,
  };
}

/**
 * Arquiva ou desarquiva. Não existe apagar.
 *
 * A decisão saiu de uma armadilha e virou uma simplificação. A armadilha:
 * `conclusoes` aponta para `tarefas` com NO_ACTION, então o banco recusaria
 * apagar uma tarefa concluída — e o erro só apareceria nessas, fazendo o
 * defeito parecer aleatório ("às vezes não deixa apagar").
 *
 * A simplificação: arquivar resolve o mesmo problema da pessoa — tirar do
 * quadro o que não interessa mais — sem nenhuma das consequências. O placar
 * fica intacto, porque apagar uma tarefa concluída REESCREVERIA O PASSADO: a
 * pontuação de meses atrás mudaria porque alguém limpou o quadro hoje.
 *
 * E há o ganho que não é técnico: arquivar por engano tem volta.
 *
 * Recorrente (09/12/2026): a tela pergunta se sai só esta ou a série toda, e
 * manda a resposta em `serie`.
 * - "esta": sai só esta, e a série continua. A próxima ocorrência só nasce ao
 *   concluir; sem criá-la aqui, excluir a de hoje encerrava a série calada.
 *   Não cria se esta já foi concluída (a conclusão já criou) nem se já existe
 *   uma depois dela.
 * - "todas": sai esta e as outras ocorrências ainda abertas da série (a de
 *   amanhã do pack, que ainda não nasceu, inclusive). As concluídas ficam: são
 *   o histórico e o placar. A série é reconhecida pelo título, pelo
 *   responsável e por repetir, como em `estenderSerie`. Cada ocorrência passa
 *   pela mesma fechadura.
 * Sem `serie`, arquiva só esta e não cria a próxima, como sempre foi.
 *
 * O desfazer manda `desfazer` com o que a exclusão devolveu: volta esta e as
 * `outras`, e sai a `proxima` que o "só esta" criou.
 */
type EntradaArquivar = {
  id: string;
  arquivar: boolean;
  serie: "esta" | "todas" | null;
  desfazer: { outras: string[]; proxima: string | null } | null;
};

export const arquivarTarefa = createServerFn({ method: "POST" })
  .validator(
    semIdentidade(
      (e: {
        id: string;
        arquivar?: boolean;
        serie?: "esta" | "todas";
        desfazer?: { outras?: string[]; proxima?: string | null };
      }): EntradaArquivar => {
        const id = guid(e?.id);
        if (!id) throw new Error("Tarefa inválida");
        // `false` explícito desarquiva; ausente arquiva, que é o caso comum.
        const arquivar = e?.arquivar !== false;
        const serie = e?.serie === "esta" || e?.serie === "todas" ? e.serie : null;
        const outras = Array.isArray(e?.desfazer?.outras)
          ? e.desfazer.outras
              .map(guid)
              .filter((x): x is string => !!x)
              .slice(0, 500)
          : [];
        const proxima = guid(e?.desfazer?.proxima);
        return {
          id,
          arquivar,
          serie: arquivar ? serie : null,
          desfazer: !arquivar && (outras.length > 0 || proxima) ? { outras, proxima } : null,
        };
      },
    ),
  )
  .handler(
    comSessao(async (eu, d: EntradaArquivar) => {
      const nada = { outras: [] as string[], proxima: null as string | null };
      /* A fechadura: quem criou, o chefe de quem criou ou de quem é
         responsável, e a gerência — a mesma regra do botão Excluir (ver
         `permissoes.server.ts`). A tela já limita quem vê o botão, mas a tela
         não é a fechadura: sem esta conferência, quem descobrisse o id de uma
         tarefa qualquer poderia tirá-la do quadro de outra pessoa.

         Recusa devolve `ok: false`, e a tela põe a tarefa de volta com um
         aviso. Antes a gerência via o botão e a fechadura não a deixava
         passar: a tarefa sumia, voltava na sincronização seguinte, e ninguém
         sabia por quê. */
      const { permissaoNaTarefa, SQL_QUEM_SOU, SQL_PREPARA_SUBORDINADOS, SQL_CONTEUDO_DA_TAREFA } =
        await import("@/lib/permissoes.server");
      if (!(await permissaoNaTarefa(eu, d.id)).conteudo) return { ok: false, ...nada };

      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();
      /* Antes de mexer: de quem era e se era do pack, para o aviso logo abaixo, e
         o que a recorrente precisa para achar a série. */
      const antes = (
        await pool
          .request()
          .input("id", sql.UniqueIdentifier, d.id)
          .query(
            `SELECT no_pack, responsavel_id, titulo, arquivada_em, recorrente, situacao, prazo
               FROM gestor.tarefas WHERE id=@id`,
          )
      ).recordset[0] as
        | {
            no_pack: boolean;
            responsavel_id: number;
            titulo: string;
            arquivada_em: Date | null;
            recorrente: boolean;
            situacao: string;
            prazo: Date | null;
          }
        | undefined;
      const r = await pool
        .request()
        .input("id", sql.UniqueIdentifier, d.id)
        .input("quando", sql.DateTimeOffset, d.arquivar ? new Date() : null)
        .query(`UPDATE gestor.tarefas SET arquivada_em=@quando WHERE id=@id`);

      /* As outras ocorrências da série: na exclusão de "todas", as abertas saem;
         no desfazer, as que aquela exclusão tirou voltam, e a próxima que o "só
         esta" criou sai. Sempre da MESMA série que esta (título, responsável e
         repetir) e pela fechadura de cada uma: o desfazer manda ids, e id vindo
         da tela não abre tarefa alheia. */
      let outras: string[] = [];
      let proxima: string | null = null;
      const mesmaSerie = `t.recorrente = 1 AND t.titulo = @titulo AND t.responsavel_id = @responsavel
                          AND t.id <> @id AND ${SQL_CONTEUDO_DA_TAREFA}`;
      const naSerie = () =>
        pool
          .request()
          .input("eu", sql.Int, eu)
          .input("id", sql.UniqueIdentifier, d.id)
          .input("titulo", sql.NVarChar, antes!.titulo)
          .input("responsavel", sql.Int, antes!.responsavel_id);

      if (r.rowsAffected[0] > 0 && antes?.recorrente && d.serie === "todas") {
        const rs = await naSerie().query(
          /* OUTPUT com INTO, como em `gravarNoBanco`: sem o INTO, uma trigger na
             tabela faria o UPDATE falhar. */
          `${SQL_QUEM_SOU}
           ${SQL_PREPARA_SUBORDINADOS}
           DECLARE @saiu TABLE (id UNIQUEIDENTIFIER);
           UPDATE t SET arquivada_em = SYSDATETIMEOFFSET()
           OUTPUT inserted.id INTO @saiu (id)
             FROM gestor.tarefas t
            WHERE ${mesmaSerie}
              AND t.arquivada_em IS NULL AND t.situacao <> N'concluida';
           SELECT id FROM @saiu;`,
        );
        outras = (rs.recordset as { id: string }[]).map((l) => String(l.id));
      }

      if (
        r.rowsAffected[0] > 0 &&
        antes?.recorrente &&
        d.serie === "esta" &&
        antes.situacao !== "concluida" &&
        antes.prazo
      ) {
        // Já existe uma depois desta (a de fora do pack nasce na hora): a série seguiu.
        const segue = await pool
          .request()
          .input("id", sql.UniqueIdentifier, d.id)
          .input("titulo", sql.NVarChar, antes.titulo)
          .input("responsavel", sql.Int, antes.responsavel_id)
          .input("prazo", sql.DateTimeOffset, antes.prazo)
          .query(
            `SELECT TOP 1 1 AS segue FROM gestor.tarefas
              WHERE id <> @id AND recorrente = 1 AND titulo = @titulo
                AND responsavel_id = @responsavel AND prazo > @prazo
                AND arquivada_em IS NULL`,
          );
        if (segue.recordset.length === 0) {
          const criada = await criarProximaOcorrencia(
            eu,
            d.id,
            "criou pela recorrência, ao excluir só a anterior",
          );
          proxima = criada?.id ? String(criada.id) : null;
        }
      }

      if (!d.arquivar && d.desfazer && antes) {
        const req = naSerie()
          .input("outras", sql.NVarChar(sql.MAX), JSON.stringify(d.desfazer.outras))
          .input("proxima", sql.UniqueIdentifier, d.desfazer.proxima);
        await req.query(
          `${SQL_QUEM_SOU}
           ${SQL_PREPARA_SUBORDINADOS}
           UPDATE t SET arquivada_em = NULL
             FROM gestor.tarefas t
            WHERE ${mesmaSerie}
              AND t.id IN (SELECT TRY_CAST(value AS UNIQUEIDENTIFIER) FROM OPENJSON(@outras));
           UPDATE t SET arquivada_em = SYSDATETIMEOFFSET()
             FROM gestor.tarefas t
            WHERE ${mesmaSerie}
              AND t.id = @proxima AND t.arquivada_em IS NULL AND t.situacao <> N'concluida';`,
        );
      }

      /* O chefe tirou (ou devolveu, no desfazer) um item do pack de OUTRA pessoa: ela fica sabendo
         (09/11/2026). Sem `tarefa_id` quando saiu, porque a tarefa arquivada não abre. O tipo
         'atribuida' faz a tela dela reler na hora. É aviso de apoio: uma falha aqui não pode virar
         "não deu para excluir" numa tarefa que já foi arquivada. */
      const mudou =
        !!antes && (d.arquivar ? antes.arquivada_em === null : antes.arquivada_em !== null);
      if (r.rowsAffected[0] > 0 && antes?.no_pack && antes.responsavel_id !== eu && mudou) {
        try {
          await pool
            .request()
            .input("dest", sql.Int, antes.responsavel_id)
            .input("de", sql.Int, eu)
            .input(
              "titulo",
              sql.NVarChar(160),
              d.arquivar ? "Item tirado do seu pack" : "Item de volta ao seu pack",
            )
            .input("descricao", sql.NVarChar(400), antes.titulo.slice(0, 400))
            .input("tarefa", sql.UniqueIdentifier, d.arquivar ? null : d.id)
            .query(
              `INSERT INTO gestor.notificacoes
                 (destinatario_id, de_pessoa_id, tipo, titulo, descricao, tarefa_id)
               VALUES (@dest, @de, 'atribuida', @titulo, @descricao, @tarefa)`,
            );
        } catch {
          /* aviso de apoio */
        }
      }

      return { ok: r.rowsAffected[0] > 0, outras, proxima };
    }),
  );

/** Uma linha da planilha "Minhas tarefas" (todas, até as concluídas e arquivadas). */
export type TarefaParaPlanilha = {
  titulo: string;
  descricao: string | null;
  situacao: string;
  prioridade: string;
  frequencia: string;
  recorrente: boolean;
  setor: string | null;
  projeto: string | null;
  criador: string | null;
  pontos: number;
  prazo: string | null;
  horario: string | null;
  criadaEm: string;
  concluidaEm: string | null;
  /** "yyyy-MM-dd" quando a pessoa disse que concluiu em outro dia. */
  dataReal: string | null;
  arquivadaEm: string | null;
  noPack: boolean;
  minutosEstimados: number | null;
  segundosTrabalhados: number;
  etiquetas: string | null;
  passos: number;
  passosFeitos: number;
  /** Do mais antigo ao mais novo, como no painel da tarefa. `em` em ISO. */
  comentarios: { autor: string | null; em: string; texto: string }[];
};

/**
 * Todas as tarefas de que eu sou o responsável, para a planilha (19/10/2026:
 * "exportar minhas tarefas completo, até as concluídas"). Diferente do quadro,
 * entram as ARQUIVADAS também — é o histórico inteiro de quem quer ver tudo o
 * que fez. Só as minhas (`responsavel_id = eu`), e só quando a pessoa clica:
 * uma consulta por clique, com teto de 20 mil linhas.
 *
 * Os comentários (09/12/2026) vêm numa segunda consulta, ao mesmo tempo que a
 * primeira, e são distribuídos pelo id da tarefa aqui — juntá-los no SQL com
 * STRING_AGG obrigaria a formatar a data no servidor, fora do fuso de quem baixa.
 */
export const exportarMinhasTarefas = createServerFn({ method: "POST" }).handler(
  comSessaoSemEntrada(async (eu): Promise<{ tarefas: TarefaParaPlanilha[] }> => {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const [r, rc] = await Promise.all([
      pool
        .request()
        .input("eu", sql.Int, eu)
        .query(
          `SELECT TOP (20000) t.id, t.titulo, t.descricao, t.situacao, t.prioridade, t.frequencia,
                  t.recorrente, t.setor, pr.nome AS projeto, cr.nome AS criador, t.pontos,
                  t.prazo, CONVERT(CHAR(5), t.horario, 108) AS horario, t.criada_em,
                  t.concluida_em, CONVERT(CHAR(10), t.data_real_de_conclusao, 23) AS data_real,
                  t.arquivada_em, t.no_pack, t.minutos_estimados,
                  (SELECT SUM(s.segundos) FROM gestor.sessoes_de_tempo s
                    WHERE s.tarefa_id = t.id AND s.pessoa_id = @eu) AS segundos,
                  (SELECT STRING_AGG(CAST(e.nome AS NVARCHAR(MAX)), N', ')
                          WITHIN GROUP (ORDER BY e.nome)
                     FROM gestor.tarefa_etiquetas te
                     INNER LOOP JOIN gestor.etiquetas e ON e.id = te.etiqueta_id
                    WHERE te.tarefa_id = t.id) AS etiquetas,
                  (SELECT COUNT(*) FROM gestor.itens_de_checklist i WHERE i.tarefa_id = t.id) AS passos,
                  (SELECT COUNT(*) FROM gestor.itens_de_checklist i
                    WHERE i.tarefa_id = t.id AND i.feito = 1) AS passos_feitos
             FROM gestor.tarefas t
             LEFT JOIN gestor.projetos pr ON pr.id = t.projeto_id
             LEFT JOIN gestor.perfis cr ON cr.pessoa_id = t.criado_por
            WHERE t.responsavel_id = @eu AND t.criada_em <= SYSDATETIMEOFFSET()
            ORDER BY t.criada_em DESC`,
        ),
      /* Mesmo filtro de tarefas da consulta acima. O índice (tarefa_id, criado_em)
         dos comentários serve a junção e a ordem. */
      pool
        .request()
        .input("eu", sql.Int, eu)
        .query(
          `SELECT c.tarefa_id, c.texto, c.criado_em, p.nome AS autor
             FROM gestor.comentarios c
             JOIN gestor.tarefas t ON t.id = c.tarefa_id
             LEFT JOIN gestor.perfis p ON p.pessoa_id = c.autor_id
            WHERE t.responsavel_id = @eu AND t.criada_em <= SYSDATETIMEOFFSET()
            ORDER BY c.tarefa_id, c.criado_em`,
        ),
    ]);

    const comentariosPorTarefa = new Map<string, TarefaParaPlanilha["comentarios"]>();
    for (const c of rc.recordset as {
      tarefa_id: string;
      texto: string;
      criado_em: Date;
      autor: string | null;
    }[]) {
      const lista = comentariosPorTarefa.get(c.tarefa_id) ?? [];
      lista.push({ autor: c.autor, em: c.criado_em.toISOString(), texto: c.texto });
      comentariosPorTarefa.set(c.tarefa_id, lista);
    }

    type Linha = {
      id: string;
      titulo: string;
      descricao: string | null;
      situacao: string;
      prioridade: string;
      frequencia: string;
      recorrente: boolean;
      setor: string | null;
      projeto: string | null;
      criador: string | null;
      pontos: number | null;
      prazo: Date | null;
      horario: string | null;
      criada_em: Date;
      concluida_em: Date | null;
      data_real: string | null;
      arquivada_em: Date | null;
      no_pack: boolean;
      minutos_estimados: number | null;
      segundos: number | null;
      etiquetas: string | null;
      passos: number;
      passos_feitos: number;
    };
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    return {
      tarefas: (r.recordset as Linha[]).map((l) => ({
        titulo: l.titulo,
        descricao: l.descricao,
        situacao: l.situacao,
        prioridade: l.prioridade,
        frequencia: l.frequencia,
        recorrente: !!l.recorrente,
        setor: l.setor,
        projeto: l.projeto,
        criador: l.criador,
        pontos: l.pontos ?? 0,
        prazo: iso(l.prazo),
        horario: l.horario,
        criadaEm: l.criada_em.toISOString(),
        concluidaEm: iso(l.concluida_em),
        dataReal: l.data_real,
        arquivadaEm: iso(l.arquivada_em),
        noPack: !!l.no_pack,
        minutosEstimados: l.minutos_estimados,
        segundosTrabalhados: l.segundos ?? 0,
        etiquetas: l.etiquetas,
        passos: l.passos,
        passosFeitos: l.passos_feitos,
        comentarios: comentariosPorTarefa.get(l.id) ?? [],
      })),
    };
  }),
);
