import { createServerFn } from "@tanstack/react-start";
import { comSessao, semIdentidade } from "@/integrations/iam/funcao-com-sessao";
import {
  paraAtividade,
  type AnexoDaTarefa,
  type LinhaDoHistorico,
  type SatelitesDaTarefa,
} from "@/lib/tarefa-satelites.functions";

/* O que ficou nas ocorrências anteriores de uma recorrente (22/12/2026).
 *
 * Cada ocorrência é uma tarefa própria, e os anexos, os comentários e o
 * histórico são dela. Com "manter o histórico" marcado, a tarefa aberta mostra
 * os das anteriores — lidos daqui, nunca copiados: o arquivo é um só no Blob, o
 * comentário guarda autor e data, e o anexo antigo não vale como comprovante da
 * ocorrência nova.
 */

/** Ocorrências por vez: uma diária passa de 200 por ano. */
const POR_VEZ = 10;

export type OcorrenciaAnterior = {
  id: string;
  /** ISO; nulo = sem prazo. */
  prazo: string | null;
  concluidaEm: string | null;
  attachments: AnexoDaTarefa[];
  comments: SatelitesDaTarefa["comments"];
  activity: SatelitesDaTarefa["activity"];
};

export const carregarHistoricoDaSerie = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((e: { tarefaId: string; pular?: number }) => {
      const tarefaId = typeof e?.tarefaId === "string" ? e.tarefaId : "";
      if (!/^[0-9a-f-]{36}$/i.test(tarefaId)) throw new Error("Tarefa inválida");
      const pular = Math.trunc(Number(e?.pular) || 0);
      return { tarefaId, pular: Math.max(0, Math.min(100_000, pular)) };
    }),
  )
  .handler(
    comSessao(
      async (
        eu,
        d: { tarefaId: string; pular: number },
      ): Promise<{ ocorrencias: OcorrenciaAnterior[]; temMais: boolean }> => {
        /* Quem vê a tarefa atual vê o histórico dela, mesmo sem ter tido acesso
           às anteriores (decisão do usuário). Por isso só esta é conferida; o
           arquivo segue a mesma regra em `permissaoNoAnexo`. */
        const { permissaoNaTarefa } = await import("@/lib/permissoes.server");
        if (!(await permissaoNaTarefa(eu, d.tarefaId)).ver) {
          throw new Error("Você não tem acesso a esta tarefa.");
        }

        const { getPool, sql } = await import("@/integrations/db.server");
        const pool = await getPool();
        const r = await pool
          .request()
          .input("t", sql.UniqueIdentifier, d.tarefaId)
          .input("pular", sql.Int, d.pular)
          // Uma a mais do que se mostra: é ela que diz se há outra página.
          .input("quantas", sql.Int, POR_VEZ + 1)
          .query(
            `DECLARE @oc TABLE (id UNIQUEIDENTIFIER PRIMARY KEY, prazo DATETIMEOFFSET(3),
                                concluida_em DATETIMEOFFSET(3), criada_em DATETIMEOFFSET(3));
             INSERT INTO @oc (id, prazo, concluida_em, criada_em)
             SELECT o.id, o.prazo, o.concluida_em, o.criada_em
               FROM gestor.tarefas a
               JOIN gestor.tarefas o ON o.serie_id = a.serie_id AND o.criada_em < a.criada_em
              WHERE a.id = @t AND a.manter_historico = 1 AND o.arquivada_em IS NULL
              ORDER BY o.criada_em DESC, o.id
             OFFSET @pular ROWS FETCH NEXT @quantas ROWS ONLY;

             SELECT id, prazo, concluida_em FROM @oc ORDER BY criada_em DESC, id;

             SELECT c.id, c.tarefa_id, c.autor_id, c.texto, c.criado_em
               FROM @oc o JOIN gestor.comentarios c ON c.tarefa_id = o.id
              ORDER BY c.criado_em DESC;

             SELECT h.id, h.tarefa_id, h.autor_id, h.tipo, h.texto, h.em
               FROM @oc o JOIN gestor.historico_da_tarefa h ON h.tarefa_id = o.id
              ORDER BY h.em DESC, h.id DESC;

             SELECT a.id, a.dono_id AS dono, a.nome, a.tamanho, a.tipo_mime, a.enviado_por, a.enviado_em
               FROM @oc o JOIN gestor.anexos a ON a.dono_tipo = 'tarefa' AND a.dono_id = o.id
              UNION ALL
             SELECT a.id, a.dono_id, a.nome, a.tamanho, a.tipo_mime, a.enviado_por, a.enviado_em
               FROM @oc o
               JOIN gestor.comentarios c ON c.tarefa_id = o.id
               JOIN gestor.anexos a ON a.dono_tipo = 'comentario' AND a.dono_id = c.id
              ORDER BY enviado_em;`,
          );

        const [linhas, comentarios, historico, anexos] = r.recordsets as unknown as [
          { id: string; prazo: Date | null; concluida_em: Date | null }[],
          { id: string; tarefa_id: string; autor_id: number; texto: string; criado_em: Date }[],
          (LinhaDoHistorico & { tarefa_id: string })[],
          {
            id: string;
            dono: string;
            nome: string;
            tamanho: number;
            tipo_mime: string;
            enviado_por: number;
            enviado_em: Date;
          }[],
        ];

        // O dono é a tarefa ou o comentário; os ids não se repetem entre as duas.
        const anexosDe = (dono: string): AnexoDaTarefa[] =>
          anexos
            .filter((a) => a.dono === dono)
            .map((a) => ({
              id: a.id,
              name: a.nome,
              size: a.tamanho,
              type: a.tipo_mime,
              dataUrl: `/api/anexo/${a.id}`,
              at: a.enviado_em.toISOString(),
              userId: String(a.enviado_por),
            }));

        return {
          temMais: linhas.length > POR_VEZ,
          ocorrencias: linhas.slice(0, POR_VEZ).map((o) => ({
            id: o.id,
            prazo: o.prazo?.toISOString() ?? null,
            concluidaEm: o.concluida_em?.toISOString() ?? null,
            attachments: anexosDe(o.id),
            comments: comentarios
              .filter((c) => c.tarefa_id === o.id)
              .map((c) => ({
                id: c.id,
                userId: String(c.autor_id),
                text: c.texto,
                at: c.criado_em.toISOString(),
                attachments: anexosDe(c.id),
              })),
            activity: paraAtividade(historico.filter((h) => h.tarefa_id === o.id)),
          })),
        };
      },
    ),
  );
