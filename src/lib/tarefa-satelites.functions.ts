import { createServerFn } from "@tanstack/react-start";
import {
  comSessao,
  comSessaoSemEntrada,
  semIdentidade,
} from "@/integrations/iam/funcao-com-sessao";
import { etiquetasDoProjeto, juntarEtiquetas } from "@/lib/etiquetas-do-projeto";
import type { LinhaDeHistorico } from "@/lib/historico.server";

/* Bloco D — o que pende da tarefa.
 *
 * Checklist, comentários, histórico, menções, etiquetas e recorrência semanal.
 * Sete tabelas que só existem em função de uma linha em `gestor.tarefas`, e por
 * isso todas com `ON DELETE CASCADE`: some a tarefa, some o que era dela.
 *
 * Tudo aqui é gravado em bloco, por tarefa. A alternativa — uma função por
 * item de checklist, outra por comentário — daria uma requisição por tecla
 * digitada e sete caminhos de erro para manter. Como a tarefa inteira já é
 * regravada a cada mudança em `salvarTarefa`, os satélites acompanham no mesmo
 * ritmo.
 *
 * A exceção é o comentário, que tem função própria: ele é a única coisa aqui
 * que uma OUTRA pessoa acrescenta à sua tarefa, e o autor precisa ser a sessão
 * de quem escreveu, não de quem salvou a tarefa por último.
 */

const guid = (v: unknown): string | null =>
  typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null;

const texto = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

/**
 * A fechadura desta página: ler ou gravar o que pende de uma tarefa exige
 * enxergá-la (ver `permissoes.server.ts`). Antes bastava estar logado — quem
 * tivesse o id lia comentários e anexos de qualquer tarefa da empresa, e
 * regravava o checklist dela.
 */
async function exigirAcesso(eu: number, tarefaId: string): Promise<void> {
  const { permissaoNaTarefa } = await import("@/lib/permissoes.server");
  const p = await permissaoNaTarefa(eu, tarefaId);
  if (!p.existe) throw new Error("Tarefa não encontrada.");
  if (!p.ver) throw new Error("Você não tem acesso a esta tarefa.");
}

/** Ordem do histórico: pelo horário, e pelo id no empate. */
const SQL_DO_HISTORICO = `SELECT id, autor_id, tipo, texto, em FROM gestor.historico_da_tarefa
                           WHERE tarefa_id=@t ORDER BY em, id`;

export type LinhaDoHistorico = {
  id: string;
  autor_id: number;
  tipo: string;
  texto: string;
  em: Date;
};

export const paraAtividade = (linhas: LinhaDoHistorico[]): SatelitesDaTarefa["activity"] =>
  linhas.map((a) => ({
    id: a.id,
    userId: String(a.autor_id),
    kind: a.tipo,
    text: a.texto,
    at: a.em.toISOString(),
  }));

/**
 * Anexo como a interface o consome.
 *
 * `dataUrl` guarda o endereço do proxy (`/api/anexo/<id>`), não o conteúdo. O
 * nome do campo ficou por compatibilidade: uma tag `<img>` não distingue os
 * dois, então as telas de exibição não mudaram. Ver `anexo-upload.ts`.
 */
export type AnexoDaTarefa = {
  id: string;
  name: string;
  size: number;
  type: string;
  dataUrl: string;
  at: string;
  userId: string;
};

export type SatelitesDaTarefa = {
  checklist: { id: string; text: string; done: boolean; soDestaVez: boolean }[];
  mentions: string[];
  tags: string[];
  recurringWeekdays: number[];
  comments: {
    id: string;
    userId: string;
    text: string;
    at: string;
    attachments: AnexoDaTarefa[];
  }[];
  activity: { id: string; userId: string; kind: string; text: string; at: string }[];
  /** Anexos da própria tarefa. Os de comentário vão dentro de cada comentário. */
  attachments: AnexoDaTarefa[];
};

/**
 * As tags desta pessoa, para as sugestões do campo de tags: as que ela criou
 * (`gestor.etiquetas.criada_por`) e as que ela usa nas tarefas que criou, com
 * em quantas dessas tarefas cada uma está.
 *
 * Só as dela, e não as das tarefas que ela enxerga: o campo sugeria as do
 * setor inteiro, e a lista de quem criava uma tarefa vinha cheia de tags dos
 * colegas (pedido do usuário, 02/10/2026). Quem criou a tag só o banco sabe —
 * a tela recebe as tags como nomes soltos em cada tarefa.
 */
export const minhasEtiquetas = createServerFn({ method: "POST" }).handler(
  comSessaoSemEntrada(async (eu): Promise<{ etiquetas: { nome: string; n: number }[] }> => {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("eu", sql.Int, eu)
      .query(
        `SELECT e.nome, COUNT(t.id) AS n
           FROM gestor.etiquetas e
           LEFT JOIN gestor.tarefa_etiquetas te ON te.etiqueta_id = e.id
           LEFT JOIN gestor.tarefas t
             ON t.id = te.tarefa_id AND t.criado_por = @eu AND t.arquivada_em IS NULL
          GROUP BY e.id, e.nome, e.criada_por
         HAVING e.criada_por = @eu OR COUNT(t.id) > 0
          ORDER BY COUNT(t.id) DESC, e.nome`,
      );
    return {
      etiquetas: (r.recordset as { nome: string; n: number }[]).map((l) => ({
        nome: l.nome,
        n: l.n,
      })),
    };
  }),
);

/** Tudo que pende de uma tarefa, numa consulta por tabela. */
export const carregarSatelites = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((e: { tarefaId: string }) => {
      const id = guid(e?.tarefaId);
      if (!id) throw new Error("Tarefa inválida");
      return { tarefaId: id };
    }),
  )
  .handler(
    comSessao(async (eu, d: { tarefaId: string }): Promise<SatelitesDaTarefa> => {
      await exigirAcesso(eu, d.tarefaId);
      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();
      const req = () => pool.request().input("t", sql.UniqueIdentifier, d.tarefaId);

      const [ck, mc, tg, dr, cm, hs, ax] = await Promise.all([
        req().query(
          `SELECT id, texto, feito, so_desta_vez FROM gestor.itens_de_checklist
            WHERE tarefa_id=@t ORDER BY ordem`,
        ),
        req().query(`SELECT pessoa_id FROM gestor.mencoes WHERE tarefa_id=@t`),
        req().query(
          // Na ordem da listagem (`COLUNAS_TAREFA`): abrir a tarefa não
          // embaralha as etiquetas do cartão.
          `SELECT e.nome FROM gestor.tarefa_etiquetas te
             JOIN gestor.etiquetas e ON e.id = te.etiqueta_id
            WHERE te.tarefa_id=@t
            ORDER BY e.nome`,
        ),
        req().query(
          `SELECT dia_da_semana FROM gestor.dias_de_recorrencia WHERE tarefa_id=@t
            ORDER BY dia_da_semana`,
        ),
        req().query(
          `SELECT id, autor_id, texto, criado_em FROM gestor.comentarios
            WHERE tarefa_id=@t ORDER BY criado_em`,
        ),
        req().query(SQL_DO_HISTORICO),
        /* Anexos da tarefa E dos comentários dela, numa consulta só.
           O UNION evita uma segunda ida ao banco por comentário — uma tarefa
           com dez comentários daria dez consultas para montar um painel.
           `dono` diz de quem é cada linha na hora de distribuir. */
        req().query(
          `SELECT a.id, a.dono_id AS dono, a.nome, a.tamanho, a.tipo_mime,
                  a.enviado_por, a.enviado_em, 'tarefa' AS origem
             FROM gestor.anexos a
            WHERE a.dono_tipo='tarefa' AND a.dono_id=@t
            UNION ALL
           SELECT a.id, a.dono_id AS dono, a.nome, a.tamanho, a.tipo_mime,
                  a.enviado_por, a.enviado_em, 'comentario' AS origem
             FROM gestor.anexos a
             JOIN gestor.comentarios c ON c.id = a.dono_id
            WHERE a.dono_tipo='comentario' AND c.tarefa_id=@t
            ORDER BY enviado_em`,
        ),
      ]);

      type LinhaAnexo = {
        id: string;
        dono: string;
        nome: string;
        tamanho: number;
        tipo_mime: string;
        enviado_por: number;
        enviado_em: Date;
        origem: "tarefa" | "comentario";
      };
      const paraAnexo = (a: LinhaAnexo): AnexoDaTarefa => ({
        id: a.id,
        name: a.nome,
        size: a.tamanho,
        type: a.tipo_mime,
        dataUrl: `/api/anexo/${a.id}`,
        at: a.enviado_em.toISOString(),
        userId: String(a.enviado_por),
      });
      const anexos = ax.recordset as LinhaAnexo[];
      const anexosDaTarefa = anexos.filter((a) => a.origem === "tarefa").map(paraAnexo);
      const porComentario = new Map<string, AnexoDaTarefa[]>();
      for (const a of anexos) {
        if (a.origem !== "comentario") continue;
        // `dono` vem como uniqueidentifier do SQL Server, que devolve MAIÚSCULO;
        // o id do comentário na outra consulta vem igual, mas normalizar aqui
        // tira a dependência disso continuar verdade.
        const chave = a.dono.toLowerCase();
        const lista = porComentario.get(chave);
        if (lista) lista.push(paraAnexo(a));
        else porComentario.set(chave, [paraAnexo(a)]);
      }

      return {
        checklist: (
          ck.recordset as { id: string; texto: string; feito: boolean; so_desta_vez: boolean }[]
        ).map((i) => ({
          id: i.id,
          text: i.texto,
          done: !!i.feito,
          soDestaVez: !!i.so_desta_vez,
        })),
        // `User.id` é string na interface inteira.
        mentions: (mc.recordset as { pessoa_id: number }[]).map((m) => String(m.pessoa_id)),
        tags: (tg.recordset as { nome: string }[]).map((t) => t.nome),
        recurringWeekdays: (dr.recordset as { dia_da_semana: number }[]).map(
          (x) => x.dia_da_semana,
        ),
        comments: (
          cm.recordset as { id: string; autor_id: number; texto: string; criado_em: Date }[]
        ).map((c) => ({
          id: c.id,
          userId: String(c.autor_id),
          text: c.texto,
          at: c.criado_em.toISOString(),
          attachments: porComentario.get(c.id.toLowerCase()) ?? [],
        })),
        attachments: anexosDaTarefa,
        activity: paraAtividade(hs.recordset as LinhaDoHistorico[]),
      };
    }),
  );

/**
 * Só o histórico de uma tarefa.
 *
 * Quem escreve o histórico agora é o servidor, então a tela não tem mais a
 * linha nova em mãos depois de gravar — ela precisa buscar. Com a tarefa aberta
 * no painel, cada gravação termina com esta leitura, e a Timeline mostra o que
 * acabou de acontecer. Leitura de uma tabela só, pelo índice (tarefa_id, em).
 */
export const carregarHistorico = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((e: { tarefaId: string }) => {
      const id = guid(e?.tarefaId);
      if (!id) throw new Error("Tarefa inválida");
      return { tarefaId: id };
    }),
  )
  .handler(
    comSessao(async (eu, d: { tarefaId: string }) => {
      await exigirAcesso(eu, d.tarefaId);
      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();
      const r = await pool
        .request()
        .input("t", sql.UniqueIdentifier, d.tarefaId)
        .query(SQL_DO_HISTORICO);
      return { activity: paraAtividade(r.recordset as LinhaDoHistorico[]) };
    }),
  );

/**
 * Regrava checklist, menções, etiquetas e recorrência de uma tarefa.
 *
 * Apaga e reinsere, como os membros do projeto. São listas curtas que chegam
 * inteiras do cliente; comparar item a item daria três consultas por lista e um
 * bug a mais para manter, com o mesmo resultado.
 *
 * Comentários e histórico NÃO são regravados aqui: eles só crescem, nunca são
 * reescritos em bloco. Regravá-los apagaria o comentário que outra pessoa
 * escreveu enquanto esta tinha a tarefa aberta. O que esta função faz com o
 * histórico é só acrescentar — o que mudou no checklist e quem foi mencionado.
 */
export const salvarSatelites = createServerFn({ method: "POST" })
  .validator(
    semIdentidade(
      (e: {
        tarefaId: string;
        checklist?: { id?: string; text: string; done?: boolean; soDestaVez?: boolean }[];
        mentions?: string[];
        tags?: string[];
        recurringWeekdays?: number[];
        /** A gravação da tarefa que veio antes desta a criou. Ver `salvarTarefa`. */
        newTask?: boolean;
      }) => {
        const tarefaId = guid(e?.tarefaId);
        if (!tarefaId) throw new Error("Tarefa inválida");

        /* AUSENTE e VAZIO são coisas diferentes, e tratá-los como iguais
           apagava dados.

           Cada bloco abaixo é um apaga-e-regrava. Enquanto campo ausente virava
           `[]`, quem chamasse esta função sem mandar as etiquetas estava, sem
           saber, pedindo "apague todas as etiquetas desta tarefa". E era
           exatamente o que acontecia: o navegador carrega a tarefa no login com
           os satélites vazios — eles só chegam quando ela é aberta — então
           qualquer gravação de uma tarefa que ninguém abriu mandava quatro
           listas vazias e limpava as quatro tabelas.

           Arrastar um cartão grava a coluna inteira, então um arrasto apagava os
           satélites de todas as tarefas da coluna de uma vez, com "Salvo." na
           tela. Confirmado no banco: sobrou uma etiqueta "gerencia" sem vínculo
           nenhum, e tarefa aqui não é apagada de verdade (só arquivada), então
           não havia cascata que explicasse o sumiço.

           Agora `undefined` quer dizer "não mexe nisso", e só uma lista de fato
           enviada autoriza o DELETE. Mandar `[]` continua esvaziando — é o que
           faz remover a última etiqueta funcionar. */
        return {
          tarefaId,
          tarefaNova: e?.newTask === true,
          checklist: Array.isArray(e?.checklist)
            ? e.checklist
                .map((i) => ({
                  text: texto(i?.text, 300),
                  done: i?.done === true,
                  soDestaVez: i?.soDestaVez === true,
                }))
                .filter((i) => i.text)
            : undefined,
          mentions: Array.isArray(e?.mentions)
            ? [
                ...new Set(
                  e.mentions.map((m) => Number(m)).filter((n) => Number.isInteger(n) && n > 0),
                ),
              ]
            : undefined,
          // Sem repetir e sem caixa, como o banco compara — ver `juntarEtiquetas`.
          tags: Array.isArray(e?.tags)
            ? juntarEtiquetas(e.tags.filter((t): t is string => typeof t === "string"))
            : undefined,
          // 0 = domingo … 6 = sábado. É o que o CHECK da tabela aceita.
          recurringWeekdays: Array.isArray(e?.recurringWeekdays)
            ? [
                ...new Set(
                  e.recurringWeekdays
                    .map((d) => Number(d))
                    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
                ),
              ]
            : undefined,
        };
      },
    ),
  )
  .handler(
    comSessao(
      async (
        eu,
        d: {
          tarefaId: string;
          tarefaNova: boolean;
          // Ausente = não mexe nesta tabela. Ver a nota no validador.
          checklist?: { text: string; done: boolean; soDestaVez: boolean }[];
          mentions?: number[];
          tags?: string[];
          recurringWeekdays?: number[];
        },
      ) => {
        await exigirAcesso(eu, d.tarefaId);
        const { getPool, sql } = await import("@/integrations/db.server");
        const { mudancasNoChecklist, pessoaNoTexto, registrarNoHistorico } =
          await import("@/lib/historico.server");
        const pool = await getPool();

        /* --- Etiquetas: quais, e garantir que existam ---
           A etiqueta é COMPARTILHADA: "Urgente" é a mesma para todo mundo, e a
           tabela guarda uma linha por nome, não uma por tarefa. Por isso o
           padrão aqui é diferente — cria se não existir, e só então liga.
           Sem isso, cada tarefa criaria a sua "Urgente" e a lista de etiquetas
           viraria uma lista de repetições.

           Subtarefa de projeto leva sempre "projeto" e o nome dele, mesmo que a
           lista enviada não traga — ver `etiquetasDoProjeto`. Quem as tira na
           tela vê as duas voltarem; é o preço de a regra valer sempre.

           A criação fica FORA da transação de baixo, e tolera corrida. Aplicar
           um modelo de pack grava dez tarefas ao mesmo tempo com a mesma
           etiqueta nova: todas viam "não existe", todas inseriam, e as que
           chegavam depois batiam no UNIQUE do nome e falhavam. Criar fora da
           transação também evita que duas gravações de tarefas diferentes se
           travem esperando uma pela etiqueta da outra. Uma etiqueta criada para
           uma gravação que depois falha fica sem uso — o que já acontecia. */
        const etiquetaPorNome = new Map<string, string>();
        let tags = d.tags;
        if (tags) {
          const projeto = await pool
            .request()
            .input("t", sql.UniqueIdentifier, d.tarefaId)
            .query(
              `SELECT p.nome FROM gestor.tarefas t
                 JOIN gestor.projetos p ON p.id = t.projeto_id
                WHERE t.id=@t`,
            );
          const nomeDoProjeto = (projeto.recordset[0] as { nome: string } | undefined)?.nome;
          if (nomeDoProjeto) tags = juntarEtiquetas(tags, etiquetasDoProjeto(nomeDoProjeto));

          for (const nome of tags) {
            const r = await pool
              .request()
              .input("nome", sql.NVarChar, nome)
              .input("por", sql.Int, eu)
              .query(
                `BEGIN TRY
                   INSERT INTO gestor.etiquetas (nome, criada_por)
                   SELECT @nome, @por
                    WHERE NOT EXISTS (SELECT 1 FROM gestor.etiquetas WHERE nome=@nome);
                 END TRY
                 BEGIN CATCH
                   -- 2601/2627: outra gravação criou a mesma etiqueta neste
                   -- instante. Ela existe, que é tudo o que importa aqui.
                   IF ERROR_NUMBER() NOT IN (2601, 2627) THROW;
                 END CATCH

                 SELECT id FROM gestor.etiquetas WHERE nome=@nome;`,
              );
            const id = (r.recordset[0] as { id: string } | undefined)?.id;
            if (id) etiquetaPorNome.set(nome, id);
          }
        }

        /* O que vai para a Timeline, juntado ao longo da função e gravado no fim.
           Em tarefa recém-criada fica vazio: os itens e as menções com que ela
           nasceu fazem parte do "criou", e listar cada um como "adicionou"
           encheria a Timeline de uma tarefa que acabou de existir. */
        const paraOHistorico: LinhaDeHistorico[] = [];

        /* Numa transação, e com a linha da tarefa travada.
           Cada lista abaixo é apaga-e-regrava. Duas gravações da mesma tarefa
           ao mesmo tempo (clique duplo, duas abas) intercalavam os passos: uma
           apagava o que a outra acabara de inserir, e a segunda inserção batia
           na chave primária — "Não foi possível salvar". Pior, a falha no meio
           deixava a lista pela metade, já apagada e só em parte regravada.
           Travada, a segunda espera a primeira terminar; na transação, ou tudo
           entra ou nada muda. */
        const tx = new sql.Transaction(pool);
        await tx.begin();
        const comTarefa = () => tx.request().input("t", sql.UniqueIdentifier, d.tarefaId);
        try {
          await comTarefa().query(
            `SELECT id FROM gestor.tarefas WITH (UPDLOCK, HOLDLOCK) WHERE id=@t`,
          );

          // --- Checklist ---
          if (d.checklist) {
            /* Lido ANTES do apaga-e-regrava, pelo mesmo motivo das menções
               abaixo: é a diferença entre as duas listas que vira linha na
               Timeline. */
            if (!d.tarefaNova) {
              const antes = await comTarefa().query(
                `SELECT texto, feito FROM gestor.itens_de_checklist
                  WHERE tarefa_id=@t ORDER BY ordem`,
              );
              paraOHistorico.push(
                ...mudancasNoChecklist(
                  (antes.recordset as { texto: string; feito: boolean }[]).map((a) => ({
                    texto: a.texto,
                    feito: !!a.feito,
                  })),
                  d.checklist.map((i) => ({ texto: i.text, feito: i.done })),
                ),
              );
            }

            await comTarefa().query(`DELETE FROM gestor.itens_de_checklist WHERE tarefa_id=@t`);
            for (const [ordem, item] of d.checklist.entries()) {
              await comTarefa()
                .input("texto", sql.NVarChar, item.text)
                .input("feito", sql.Bit, item.done)
                .input("ordem", sql.Int, ordem)
                .input("so_desta_vez", sql.Bit, item.soDestaVez)
                .query(
                  `INSERT INTO gestor.itens_de_checklist (tarefa_id, texto, feito, ordem, so_desta_vez)
                   VALUES (@t, @texto, @feito, @ordem, @so_desta_vez)`,
                );
            }
          }

          /* --- Menções ---
             Quem já estava mencionado, lido ANTES do apaga-e-regrava. É a
             diferença entre os dois conjuntos que vira aviso: sem essa leitura,
             toda gravação da tarefa avisaria de novo as mesmas pessoas, e
             mencionar alguém uma vez renderia uma notificação por clique em
             salvar — que é mais ou menos a definição de sineta ignorada. */
          const mencoes = d.mentions;
          if (mencoes) {
            const antes = await comTarefa().query(
              `SELECT pessoa_id FROM gestor.mencoes WHERE tarefa_id=@t`,
            );
            const jaMencionados = new Set(
              (antes.recordset as { pessoa_id: number }[]).map((m) => m.pessoa_id),
            );

            await comTarefa().query(`DELETE FROM gestor.mencoes WHERE tarefa_id=@t`);
            for (const p of mencoes) {
              await comTarefa()
                .input("p", sql.Int, p)
                .query(`INSERT INTO gestor.mencoes (tarefa_id, pessoa_id) VALUES (@t, @p)`);
            }

            /* O aviso da menção nasce aqui porque é aqui que a menção existe —
               `salvarTarefa` grava a tarefa e não enxerga esta lista. Quem se
               menciona não recebe nada, e o texto do aviso vem do título gravado
               na tabela, não de um campo que o navegador mandaria junto.

               O `responsavel_id <> @p` evita o aviso em dobro. Criar uma tarefa
               para o João e mencionar o João são a mesma intenção, e sem esta
               linha ele receberia "Nova tarefa" e "Você foi mencionado" pela mesma
               coisa. É também o que segura o pack: cada tarefa dele menciona o
               destinatário, então dez tarefas virariam dez menções e a supressão
               por `no_pack` do lado de `salvarTarefa` não teria servido para nada.

               O preço é estreito e conhecido: mencionar alguém numa tarefa que já
               é dela deixa de avisar. Quem é dono da tarefa já a vê no quadro. */
            for (const p of mencoes.filter((x) => x !== eu && !jaMencionados.has(x))) {
              await comTarefa()
                .input("p", sql.Int, p)
                .input("de", sql.Int, eu)
                .query(
                  `INSERT INTO gestor.notificacoes
                     (destinatario_id, de_pessoa_id, tipo, titulo, descricao, tarefa_id)
                   SELECT @p, @de, 'mencao', N'Você foi mencionado', t.titulo, t.id
                     FROM gestor.tarefas t
                    WHERE t.id=@t AND t.responsavel_id <> @p`,
                );
            }

            /* Na Timeline entra toda menção nova, inclusive a de quem já é dono
               da tarefa — o filtro acima é sobre não avisar em dobro, e aqui não
               há aviso nenhum, só o registro de que a pessoa foi chamada. */
            if (!d.tarefaNova) {
              for (const p of mencoes.filter((x) => !jaMencionados.has(x))) {
                paraOHistorico.push({ tipo: "mencao", texto: `mencionou ${pessoaNoTexto(p)}` });
              }
            }
          }

          // --- Dias de recorrência ---
          if (d.recurringWeekdays) {
            await comTarefa().query(`DELETE FROM gestor.dias_de_recorrencia WHERE tarefa_id=@t`);
            for (const dia of d.recurringWeekdays) {
              await comTarefa()
                .input("d", sql.TinyInt, dia)
                .query(
                  `INSERT INTO gestor.dias_de_recorrencia (tarefa_id, dia_da_semana) VALUES (@t, @d)`,
                );
            }
          }

          // --- Etiquetas: a ligação, com as que já existem garantidas acima ---
          if (tags) {
            await comTarefa().query(`DELETE FROM gestor.tarefa_etiquetas WHERE tarefa_id=@t`);
            for (const id of new Set(etiquetaPorNome.values())) {
              await comTarefa()
                .input("e", sql.UniqueIdentifier, id)
                .query(
                  `INSERT INTO gestor.tarefa_etiquetas (tarefa_id, etiqueta_id)
                   SELECT @t, @e
                    WHERE NOT EXISTS (SELECT 1 FROM gestor.tarefa_etiquetas
                                       WHERE tarefa_id=@t AND etiqueta_id=@e)`,
                );
            }
          }

          await tx.commit();
        } catch (e) {
          await tx.rollback().catch(() => {});
          /* No log do servidor, com a tarefa e quem gravava. O motivo também
             chega ao aviso na tela, mas lá ele fica no computador de quem
             clicou; aqui dá para achá-lo depois. */
          console.error("[satelites] gravação falhou:", {
            tarefa: d.tarefaId,
            por: eu,
            erro: (e as Error)?.message,
          });
          throw e;
        }

        /* A próxima ocorrência que ainda não nasceu acompanha estas listas.
           Ela é criada pelo servidor no mesmo pedido que concluiu esta tarefa
           (ver criarProximaOcorrencia, em tarefas.functions.ts) e copia as
           listas que o banco tinha naquele instante — antes desta gravação, que
           chega logo depois. Quem mexeu no checklist ou nas etiquetas no mesmo
           "Salvar" que concluiu veria a próxima nascer com a lista antiga.
           Ninguém enxerga a ocorrência antes de ela nascer, então regravar as
           listas dela não pisa em nada. Complemento: uma falha fica no log. */
        await pool
          .request()
          .input("t", sql.UniqueIdentifier, d.tarefaId)
          .query(
            `DECLARE @proxima UNIQUEIDENTIFIER = (
               SELECT TOP 1 f.id FROM gestor.tarefas f
                 JOIN gestor.tarefas a ON a.id = @t
                WHERE a.recorrente = 1 AND a.concluida_em IS NOT NULL
                  AND f.id <> a.id AND f.recorrente = 1
                  AND f.titulo = a.titulo AND f.responsavel_id = a.responsavel_id
                  AND f.arquivada_em IS NULL AND f.criada_em > SYSDATETIMEOFFSET()
                ORDER BY f.criada_em);
             IF @proxima IS NOT NULL
             BEGIN
               DELETE FROM gestor.itens_de_checklist WHERE tarefa_id = @proxima;
               INSERT INTO gestor.itens_de_checklist (tarefa_id, texto, feito, ordem)
               -- Só os itens fixos: o "só desta vez" fica nesta ocorrência (22/10/2026).
               SELECT @proxima, texto, 0, ordem FROM gestor.itens_de_checklist
                WHERE tarefa_id = @t AND so_desta_vez = 0;

               DELETE FROM gestor.tarefa_etiquetas WHERE tarefa_id = @proxima;
               INSERT INTO gestor.tarefa_etiquetas (tarefa_id, etiqueta_id)
               SELECT @proxima, etiqueta_id FROM gestor.tarefa_etiquetas WHERE tarefa_id = @t;

               DELETE FROM gestor.mencoes WHERE tarefa_id = @proxima;
               INSERT INTO gestor.mencoes (tarefa_id, pessoa_id)
               SELECT @proxima, pessoa_id FROM gestor.mencoes WHERE tarefa_id = @t;

               DELETE FROM gestor.dias_de_recorrencia WHERE tarefa_id = @proxima;
               INSERT INTO gestor.dias_de_recorrencia (tarefa_id, dia_da_semana)
               SELECT @proxima, dia_da_semana FROM gestor.dias_de_recorrencia WHERE tarefa_id = @t;
             END`,
          )
          .catch((e) =>
            console.warn("[satelites] próxima ocorrência não acompanhou as listas:", {
              tarefa: d.tarefaId,
              erro: (e as Error)?.message,
            }),
          );

        // Por último: só depois de as listas estarem gravadas.
        await registrarNoHistorico(d.tarefaId, eu, paraOHistorico);

        return { ok: true };
      },
    ),
  );

/**
 * Acrescenta um comentário.
 *
 * Função separada porque o autor precisa ser a sessão de quem ESCREVEU. Se o
 * comentário viajasse junto com o resto da tarefa, o autor seria quem salvou a
 * tarefa por último — e um comentário assinado pela pessoa errada é pior que
 * comentário nenhum.
 */
export const comentarNaTarefa = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((e: { tarefaId: string; texto: string; comAnexo?: boolean }) => {
      const tarefaId = guid(e?.tarefaId);
      if (!tarefaId) throw new Error("Tarefa inválida");
      const t = texto(e?.texto, 100_000);
      // Comentário só com anexo (o recado de voz, a gravação de tela) não tem texto.
      if (!t && e?.comAnexo !== true) throw new Error("Comentário vazio");
      return { tarefaId, texto: t };
    }),
  )
  .handler(
    comSessao(async (eu, d: { tarefaId: string; texto: string }) => {
      await exigirAcesso(eu, d.tarefaId);
      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();
      const r = await pool
        .request()
        .input("t", sql.UniqueIdentifier, d.tarefaId)
        .input("autor", sql.Int, eu)
        .input("texto", sql.NVarChar(sql.MAX), d.texto)
        .query(
          `INSERT INTO gestor.comentarios (tarefa_id, autor_id, texto)
           OUTPUT INSERTED.id, INSERTED.criado_em
           VALUES (@t, @autor, @texto)`,
        );
      const c = r.recordset[0] as { id: string; criado_em: Date };

      /* Quem precisa saber: o responsável, quem pediu a tarefa e quem estava
         mencionado nela. O `UNION` já elimina a repetição de quem é duas
         coisas ao mesmo tempo — e quem escreveu não se avisa.

         O título do aviso não traz o nome de quem comentou de propósito. O nome
         mora na IAM, não aqui, e congelá-lo dentro da notificação faria a sineta
         mostrar para sempre o nome que a pessoa tinha no dia. `de_pessoa_id` é
         o suficiente: a tela resolve o nome atual na hora de desenhar. */
      await pool
        .request()
        .input("t", sql.UniqueIdentifier, d.tarefaId)
        .input("autor", sql.Int, eu)
        .input("resumo", sql.NVarChar, d.texto.slice(0, 200))
        .query(
          `INSERT INTO gestor.notificacoes
             (destinatario_id, de_pessoa_id, tipo, titulo, descricao, tarefa_id)
           SELECT DISTINCT d.pessoa_id, @autor, 'mencao', N'Novo comentário',
                  LEFT(t.titulo + N': ' + @resumo, 400), t.id
             FROM gestor.tarefas t
             JOIN (SELECT responsavel_id AS pessoa_id FROM gestor.tarefas WHERE id=@t
                   UNION
                   SELECT criado_por FROM gestor.tarefas WHERE id=@t
                   UNION
                   SELECT pessoa_id FROM gestor.mencoes WHERE tarefa_id=@t) d ON 1=1
            WHERE t.id=@t AND d.pessoa_id <> @autor`,
        );

      return { id: c.id, at: c.criado_em.toISOString() };
    }),
  );

/* O histórico não tem mais função de escrita aberta ao navegador. Quem grava
   é o servidor, no mesmo comando que cria o fato — ver `historico.server.ts`.
   O comentário também deixou de gravar "comentou": a Timeline já mostra o
   próprio comentário, e a linha extra fazia cada um aparecer duas vezes. */
