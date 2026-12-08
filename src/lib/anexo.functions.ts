import { createServerFn } from "@tanstack/react-start";
import { comSessao, semIdentidade } from "@/integrations/iam/funcao-com-sessao";

/* Anexo: o arquivo vai para o Blob, a linha vai para `gestor.anexos`.
 *
 * É a premissa 2 do schema saindo do papel. Antes, cada anexo era uma string
 * base64 de até 3 MB guardada dentro do JSON do navegador — e, no chat, dentro
 * de uma coluna. Gravar arquivo em coluna incha a tabela, alonga o backup e faz
 * qualquer `SELECT *` descuidado arrastar megabytes pela rede.
 *
 * Agora a tabela guarda a URL. O conteúdo mora no contêiner `gestor` do Azure
 * Storage, e quem lê passa pelo nosso servidor — a credencial do contêiner
 * nunca chega ao navegador. Ver o comentário do topo de `blob.server.ts`.
 */

/** Teto por arquivo. O mesmo que o chat já usava, agora dito em um lugar só. */
const MAX_BYTES = 5 * 1024 * 1024;

/** O que a interface precisa saber depois de enviar. */
export type AnexoGravado = {
  id: string;
  nome: string;
  tamanho: number;
  tipoMime: string;
  /** Endereço para exibir. Passa pelo nosso servidor, não pelo Azure direto. */
  url: string;
};

/* "mural" (14/10/2026): as fotos de um post do Mural. "grupo" e "msg_grupo"
   (08/12/2026): a foto de um grupo do chat e os anexos das mensagens dele. */
const DONOS = [
  "tarefa",
  "comentario",
  "projeto",
  "mensagem",
  "mural",
  "grupo",
  "msg_grupo",
] as const;
type Dono = (typeof DONOS)[number];

/**
 * Recebe o arquivo em base64 e devolve o anexo gravado.
 *
 * Base64 e não upload binário porque é o formato que a interface já produz — o
 * seletor de arquivo lê como data URL. Custa 33% a mais de tráfego na subida, e
 * é o preço de não reescrever as cinco telas que anexam arquivo hoje. Se um dia
 * incomodar, o caminho é uma rota que recebe `multipart/form-data`; a tabela e
 * o Blob não mudam.
 */
export const enviarAnexo = createServerFn({ method: "POST" })
  .validator(
    semIdentidade(
      (entrada: {
        donoTipo: string;
        donoId: string;
        nome: string;
        tipoMime: string;
        /** `data:<mime>;base64,<...>` ou só o base64. */
        conteudo: string;
      }) => {
        const donoTipo = entrada?.donoTipo;
        if (!(DONOS as readonly string[]).includes(donoTipo)) {
          throw new Error("Tipo de dono inválido");
        }
        const donoId = typeof entrada?.donoId === "string" ? entrada.donoId.trim() : "";
        if (!/^[0-9a-f-]{36}$/i.test(donoId)) throw new Error("Dono inválido");

        const nome =
          typeof entrada?.nome === "string" && entrada.nome.trim()
            ? entrada.nome.trim().slice(0, 260)
            : "arquivo";

        const conteudo = typeof entrada?.conteudo === "string" ? entrada.conteudo : "";
        if (!conteudo) throw new Error("Arquivo vazio");

        return {
          donoTipo: donoTipo as Dono,
          donoId,
          nome,
          tipoMime:
            typeof entrada?.tipoMime === "string" && entrada.tipoMime.trim()
              ? entrada.tipoMime.trim().slice(0, 120)
              : "application/octet-stream",
          conteudo,
        };
      },
    ),
  )
  .handler(
    comSessao(
      async (
        eu,
        dados: {
          donoTipo: Dono;
          donoId: string;
          nome: string;
          tipoMime: string;
          conteudo: string;
        },
      ): Promise<AnexoGravado> => {
        // Só anexa em quem enxerga — ver `permissoes.server.ts`.
        const { podeVerDonoDeAnexo } = await import("@/lib/permissoes.server");
        if (!(await podeVerDonoDeAnexo(eu, dados.donoTipo, dados.donoId))) {
          throw new Error("Você não tem acesso a onde este arquivo seria anexado.");
        }
        /* A foto do grupo do chat (08/12/2026) é do administrador: o membro vê,
           mas não troca. */
        if (dados.donoTipo === "grupo") {
          const { permissaoNoAnexoDoGrupo } = await import("@/lib/chat-grupos.server");
          if (!(await permissaoNoAnexoDoGrupo(eu, "grupo", dados.donoId)).remover) {
            throw new Error("Só o administrador troca a foto do grupo.");
          }
        }
        /* No mural, só o autor põe foto no próprio post, e no máximo quatro. */
        if (dados.donoTipo === "mural") {
          const { podeAnexarNoPost } = await import("@/lib/mural.server");
          if (!(await podeAnexarNoPost(eu, dados.donoId))) {
            throw new Error("Este post já tem fotos demais (ou não é seu).");
          }
        }

        // A vírgula separa o cabeçalho do data URL do conteúdo. Sem data URL,
        // a string inteira já é o base64.
        const virgula = dados.conteudo.indexOf(",");
        const base64 = dados.conteudo.startsWith("data:")
          ? dados.conteudo.slice(virgula + 1)
          : dados.conteudo;

        let bytes: Buffer;
        try {
          bytes = Buffer.from(base64, "base64");
        } catch {
          throw new Error("Arquivo em formato inesperado");
        }
        // Conferido depois de decodificar, e não no tamanho da string: base64
        // engorda o texto em 33%, então medir a string recusaria arquivo de
        // 3.8 MB dizendo que passou de 5.
        if (!bytes.byteLength) throw new Error("Arquivo vazio");
        if (bytes.byteLength > MAX_BYTES) {
          throw new Error("Arquivo muito grande. O limite é 5 MB.");
        }

        const { getPool, sql } = await import("@/integrations/db.server");
        const pool = await getPool();

        /* O id sai do banco antes do arquivo subir, e é ele que nomeia o blob.
           A ordem importa: nome de arquivo é dado de fora, e dois "orçamento.pdf"
           não podem disputar o mesmo lugar no contêiner. */
        const novo = await pool.request().query(`SELECT NEWID() AS id`);
        const id = (novo.recordset[0] as { id: string }).id;

        /* Cópia para um `ArrayBuffer` próprio.
           O `Buffer` do Node é uma visão sobre um buffer compartilhado e
           reaproveitado — mandá-lo direto arriscaria enviar bytes de outra
           coisa se ele fosse reciclado no meio do envio. A cópia custa uma
           passada em até 5 MB e tira a dúvida. */
        const corpo = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(corpo).set(bytes);

        const { caminhoDoAnexo, enviarParaOBlob } = await import("@/integrations/blob.server");
        const url = await enviarParaOBlob(
          caminhoDoAnexo(dados.donoTipo, id),
          corpo,
          dados.tipoMime,
        );

        /* A linha só entra depois do arquivo estar gravado.
           Na ordem inversa, uma falha no envio deixaria a tabela apontando para
           um arquivo que não existe — e isso não dá erro na hora, dá erro meses
           depois, quando alguém clica. */
        await pool
          .request()
          .input("id", sql.UniqueIdentifier, id)
          .input("dono_tipo", sql.NVarChar, dados.donoTipo)
          .input("dono_id", sql.UniqueIdentifier, dados.donoId)
          .input("nome", sql.NVarChar, dados.nome)
          .input("tamanho", sql.BigInt, bytes.byteLength)
          .input("mime", sql.NVarChar, dados.tipoMime)
          .input("url", sql.NVarChar, url)
          .input("por", sql.Int, eu)
          .query(
            `INSERT INTO gestor.anexos
               (id, dono_tipo, dono_id, nome, tamanho, tipo_mime, url, enviado_por)
             VALUES (@id, @dono_tipo, @dono_id, @nome, @tamanho, @mime, @url, @por)`,
          );

        /* Anexo de tarefa aparece na Timeline. O de comentário não: ele já
           aparece dentro do próprio comentário. */
        if (dados.donoTipo === "tarefa") {
          const { registrarNoHistorico } = await import("@/lib/historico.server");
          await registrarNoHistorico(dados.donoId, eu, [
            { tipo: "editada", texto: `anexou "${dados.nome}"` },
          ]);
        }

        // A foto nova aparece no feed guardado do mural na hora.
        if (dados.donoTipo === "mural") {
          const { esquecerFeed } = await import("@/lib/mural.server");
          await esquecerFeed();
        }

        // E na conversa aberta das duas pontas, na próxima pergunta.
        if (dados.donoTipo === "mensagem") {
          const { anexoDeMensagemMudou } = await import("@/lib/sinal-das-conversas.server");
          await anexoDeMensagemMudou(dados.donoId);
        }
        // No grupo, em todos os membros.
        if (dados.donoTipo === "msg_grupo") {
          const { anexoDeMensagemDoGrupoMudou } = await import("@/lib/sinal-das-conversas.server");
          await anexoDeMensagemDoGrupoMudou(dados.donoId);
        }

        return {
          id,
          nome: dados.nome,
          tamanho: bytes.byteLength,
          tipoMime: dados.tipoMime,
          // Endereço do nosso proxy, não do Azure: a credencial do contêiner
          // não pode atravessar para o navegador.
          url: `/api/anexo/${id}`,
        };
      },
    ),
  );

/**
 * Apaga um anexo — a linha e o arquivo.
 *
 * Existia `apagarDoBlob` e não existia quem a chamasse: remover anexo pela tela
 * só tirava da lista em memória, então ele voltava no recarregamento e o
 * arquivo ficava no contêiner para sempre.
 *
 * A ordem é a inversa do envio, e de propósito. Ali a linha só entra depois do
 * arquivo estar gravado, para a tabela nunca apontar para o vazio; aqui a linha
 * sai primeiro, para nunca sobrar linha apontando para arquivo que já foi. O
 * pior caso dos dois lados é um arquivo órfão no Blob, que não quebra tela
 * nenhuma.
 */
export const removerAnexo = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((entrada: { id: string }) => {
      const id = typeof entrada?.id === "string" ? entrada.id.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Anexo inválido");
      return { id };
    }),
  )
  .handler(
    comSessao(async (eu, dados: { id: string }) => {
      /* A fechadura: quem enviou o arquivo, ou quem mexe no conteúdo do dono
         dele — na tarefa (ou no comentário dela), quem criou, o chefe ou a
         gerência; no projeto, o dono, o chefe dele ou a gerência. Na conversa
         de chat, só quem mandou. Antes qualquer pessoa logada apagava qualquer
         anexo pelo id, inclusive o comprovante de uma tarefa já concluída. */
      const { permissaoNoAnexo } = await import("@/lib/permissoes.server");
      const permissao = await permissaoNoAnexo(eu, dados.id);
      if (!permissao.existe) return { ok: true, removido: false };
      if (!permissao.remover) throw new Error("Você não pode remover este anexo.");

      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();

      /* `DELETE ... OUTPUT` em vez de SELECT seguido de DELETE: numa chamada
         só, e sem a janela em que duas remoções simultâneas leem a mesma linha
         e tentam apagar o mesmo arquivo duas vezes. Quem não apagou nada
         recebe zero linhas e não toca no Blob. */
      const r = await pool
        .request()
        .input("id", sql.UniqueIdentifier, dados.id)
        .query(
          `DELETE FROM gestor.anexos
           OUTPUT DELETED.url, DELETED.dono_tipo, DELETED.dono_id, DELETED.nome
            WHERE id=@id`,
        );

      const linha = r.recordset[0] as
        { url: string; dono_tipo: string; dono_id: string; nome: string } | undefined;
      if (!linha) return { ok: true, removido: false };

      /* Sem esta linha, a Timeline mostraria "anexou" para um arquivo que não
         está mais na tarefa, e ninguém saberia quem o tirou. */
      if (linha.dono_tipo === "tarefa") {
        const { registrarNoHistorico } = await import("@/lib/historico.server");
        await registrarNoHistorico(linha.dono_id, eu, [
          { tipo: "editada", texto: `removeu o anexo "${linha.nome}"` },
        ]);
      }
      if (linha.dono_tipo === "mensagem") {
        const { anexoDeMensagemMudou } = await import("@/lib/sinal-das-conversas.server");
        await anexoDeMensagemMudou(linha.dono_id);
      }
      if (linha.dono_tipo === "msg_grupo") {
        const { anexoDeMensagemDoGrupoMudou } = await import("@/lib/sinal-das-conversas.server");
        await anexoDeMensagemDoGrupoMudou(linha.dono_id);
      }

      const { apagarDoBlob } = await import("@/integrations/blob.server");
      await apagarDoBlob(linha.url);
      return { ok: true, removido: true };
    }),
  );

/** Anexos de uma tarefa, comentário, projeto ou mensagem. */
export const listarAnexos = createServerFn({ method: "POST" })
  .validator(
    semIdentidade((entrada: { donoTipo: string; donoId: string }) => {
      if (!(DONOS as readonly string[]).includes(entrada?.donoTipo)) {
        throw new Error("Tipo de dono inválido");
      }
      const donoId = typeof entrada?.donoId === "string" ? entrada.donoId.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(donoId)) throw new Error("Dono inválido");
      return { donoTipo: entrada.donoTipo as Dono, donoId };
    }),
  )
  .handler(
    comSessao(async (eu, dados: { donoTipo: Dono; donoId: string }) => {
      // Só de quem enxerga o dono — ver `permissoes.server.ts`.
      const { podeVerDonoDeAnexo } = await import("@/lib/permissoes.server");
      if (!(await podeVerDonoDeAnexo(eu, dados.donoTipo, dados.donoId))) return { anexos: [] };

      const { getPool, sql } = await import("@/integrations/db.server");
      const pool = await getPool();
      const r = await pool
        .request()
        .input("dono_tipo", sql.NVarChar, dados.donoTipo)
        .input("dono_id", sql.UniqueIdentifier, dados.donoId)
        .query(
          `SELECT id, nome, tamanho, tipo_mime, enviado_por, enviado_em
             FROM gestor.anexos
            WHERE dono_tipo=@dono_tipo AND dono_id=@dono_id
            ORDER BY enviado_em`,
        );
      return {
        anexos: (
          r.recordset as {
            id: string;
            nome: string;
            tamanho: number;
            tipo_mime: string;
            enviado_por: number;
            enviado_em: Date;
          }[]
        ).map((a) => ({
          id: a.id,
          nome: a.nome,
          tamanho: a.tamanho,
          tipoMime: a.tipo_mime,
          enviadoPor: String(a.enviado_por),
          enviadoEm: a.enviado_em.toISOString(),
          url: `/api/anexo/${a.id}`,
        })),
      };
    }),
  );
