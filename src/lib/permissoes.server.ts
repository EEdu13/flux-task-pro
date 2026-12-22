/*
 * Quem pode o quê — a fechadura do servidor.
 *
 * A tela sempre escondeu os botões de quem não podia, e o servidor não
 * conferia nada: qualquer pessoa logada regravava qualquer tarefa pelo id
 * (título e pontos inclusive), apagava anexo, projeto e modelo de pack de
 * qualquer um e definia a meta de qualquer setor. Esconder botão é conforto;
 * a regra de verdade mora aqui, e as telas seguem a mesma (ver `permissoes.ts`).
 *
 * Três papéis contam, do mesmo jeito em todo lugar:
 *   - a gerência pode tudo;
 *   - o dono pode o que é seu (na tarefa, quem a criou);
 *   - o supervisor pode o que é da equipe dele — é o chefe direto de quem
 *     criou ou de quem é responsável. Decisão do usuário, 30/09/2026: o
 *     supervisor precisa mexer inclusive nas tarefas dos subordinados, para
 *     incluir algo em que ele pensou.
 *
 * A chefia é o organograma: quem aparece como SUPERVISOR ou COORDENADOR da
 * pessoa em `dbo.COLABORADORES` (ver `SQL_MEUS_SUBORDINADOS`). É por nome
 * porque é o que existe; sem acento e sem caixa, para o "JOÃO" do RH casar
 * com o "João" da IAM.
 *
 * Arquivo `.server.ts`: só o servidor importa. O SQL daqui é montado com
 * trechos fixos deste arquivo, nunca com valor vindo de fora — os ids entram
 * sempre como parâmetro.
 */

/** Declara @gerente, @papel_eu, @setor_eu e @nome_eu a partir de @eu. */
export const SQL_QUEM_SOU = `
  DECLARE @gerente BIT = 0, @papel_eu NVARCHAR(40) = N'adm',
          @setor_eu NVARCHAR(400) = NULL, @nome_eu NVARCHAR(400) = NULL;
  SELECT @papel_eu = COALESCE(papel, N'adm'), @setor_eu = setor, @nome_eu = nome
    FROM gestor.perfis WHERE pessoa_id = @eu;
  SET @gerente = CASE WHEN @papel_eu = N'gerente' THEN 1 ELSE 0 END;`;

/**
 * Os ids de quem responde a @eu no organograma: as pessoas de quem @eu é
 * SUPERVISOR ou COORDENADOR em `dbo.COLABORADORES` (ativos) ou
 * `dbo.COLABORADORES_EXTERNOS`. Só usa @eu.
 *
 * Decisão do usuário, 07/10/2026: a visibilidade sai do organograma, não do
 * setor da IAM. A Luana, do financeiro e sem equipe na IAM, via as tarefas do
 * setor inteiro. Agora cada um vê o que é seu e o que é de quem responde a
 * ele — o coordenador inclusive, que está na mesma linha do subordinado.
 *
 * O nome é a chave porque é o que liga `gestor.perfis` ao organograma, igual
 * a `listarPessoas`. A própria pessoa fica de fora: na tabela muita gente é
 * supervisora de si mesma.
 */
/**
 * Preenche `@subs` com os ids de quem responde a @eu — UMA vez por comando.
 * Tem de vir antes de qualquer uso de `SQL_MEUS_SUBORDINADOS`; o
 * `SQL_QUEM_SOU` já o inclui.
 *
 * Por que uma tabela, e não a subconsulta direto no filtro: na subconsulta o
 * banco refazia a comparação de nomes (LTRIM + COLLATE, sem índice possível)
 * para cada tarefa da lista. Em 08/10/2026, no ar, isso levou a CPU do banco
 * compartilhado a 100% por mais de uma hora — a lista de tarefas custava
 * 725 ms e 171 mil leituras por chamada.
 *
 * E a ordem da conta mudou: primeiro os NOMES do organograma que respondem a
 * mim (um filtro nas duas tabelas, poucas linhas); só então o cruzamento com
 * `perfis`. Antes era cada perfil contra o organograma inteiro.
 */
export const SQL_PREPARA_SUBORDINADOS = `
  DECLARE @subs TABLE (id INT PRIMARY KEY);
  DECLARE @chefe_subs NVARCHAR(400) =
    (SELECT LTRIM(RTRIM(nome)) FROM gestor.perfis WHERE pessoa_id = @eu);
  IF @chefe_subs IS NOT NULL
    INSERT INTO @subs (id)
    SELECT DISTINCT sub.pessoa_id
      FROM (SELECT LTRIM(RTRIM(col.NOME)) AS nome FROM dbo.COLABORADORES col
             WHERE col.SITUACAO = '1'
               AND (LTRIM(RTRIM(col.SUPERVISOR)) COLLATE Latin1_General_CI_AI = @chefe_subs COLLATE Latin1_General_CI_AI
                 OR LTRIM(RTRIM(col.COORDENADOR)) COLLATE Latin1_General_CI_AI = @chefe_subs COLLATE Latin1_General_CI_AI)
            UNION
            SELECT LTRIM(RTRIM(ext.NOME)) FROM dbo.COLABORADORES_EXTERNOS ext
             WHERE ext.ATIVO = 1
               AND (LTRIM(RTRIM(ext.SUPERVISOR)) COLLATE Latin1_General_CI_AI = @chefe_subs COLLATE Latin1_General_CI_AI
                 OR LTRIM(RTRIM(ext.COORDENADOR)) COLLATE Latin1_General_CI_AI = @chefe_subs COLLATE Latin1_General_CI_AI)
           ) AS n
      JOIN gestor.perfis sub
        ON LTRIM(RTRIM(sub.nome)) COLLATE Latin1_General_CI_AI = n.nome COLLATE Latin1_General_CI_AI
     WHERE sub.pessoa_id <> @eu;`;

/** Os ids de quem responde a @eu — lê `@subs`; ver `SQL_PREPARA_SUBORDINADOS`. */
export const SQL_MEUS_SUBORDINADOS = `(SELECT id FROM @subs)`;

/** @eu é supervisor ou coordenador de uma destas pessoas (expressões SQL que dão o id). */
export function sqlChefeDe(...pessoas: string[]): string {
  return `(${pessoas.map((p) => `${p} IN ${SQL_MEUS_SUBORDINADOS}`).join(" OR ")})`;
}

/**
 * Mexe no conteúdo da tarefa `t` — título, descrição, pontos e "exigir
 * comprovante" — e a exclui: quem criou, o chefe de quem criou ou de quem é
 * responsável, e a gerência.
 *
 * O item do PACK é de quem o recebe (decisão do usuário, 09/11/2026: "o pack é da
 * pessoa"): o responsável também mexe no conteúdo dele, mesmo que o chefe o tenha
 * criado. Sem isso, no 1º dia a pessoa não editava o texto do que o chefe mandou, e do
 * 2º em diante podia, porque a próxima ocorrência nasce com ela como criadora.
 */
export const SQL_CONTEUDO_DA_TAREFA = `(@gerente = 1 OR t.criado_por = @eu
  OR (t.no_pack = 1 AND t.responsavel_id = @eu)
  OR ${sqlChefeDe("t.criado_por", "t.responsavel_id")})`;

/**
 * Vê a tarefa `t` e mexe no dia a dia dela (situação, prazo, responsável,
 * checklist, comentário). A regra da listagem — gerência, quem criou, quem é
 * responsável e a chefia no organograma —, mais quem foi mencionado.
 */
export const SQL_VE_A_TAREFA = `(${SQL_CONTEUDO_DA_TAREFA} OR t.responsavel_id = @eu
  OR EXISTS (SELECT 1 FROM gestor.mencoes m WHERE m.tarefa_id = t.id AND m.pessoa_id = @eu))`;

/**
 * As tarefas que chegam à LISTA de uma pessoa, na tela e no bot do Telegram:
 * a gerência vê todas; os demais, as suas (responsável ou criadora), as de
 * quem responde a elas no organograma e aquelas em que foram mencionados.
 * Usa só @eu. `alias` é o prefixo da tabela de tarefas ("t."), para quando a
 * consulta junta outra tabela que também tem `id`.
 *
 * O setor saiu em 07/10/2026: com ele, quem era do setor via a tarefa de todo
 * mundo do setor. A menção entrou em 02/10/2026 — quem era mencionado numa
 * tarefa de outra equipe recebia o aviso e não achava a tarefa.
 */
export function sqlListaDeTarefas(papel: string, alias = ""): string {
  if (papel === "gerente") return "1=1";
  const a = alias;
  return `(${a}responsavel_id=@eu OR ${a}criado_por=@eu
    OR ${a}id IN (SELECT m.tarefa_id FROM gestor.mencoes m WHERE m.pessoa_id=@eu)
    OR ${a}responsavel_id IN ${SQL_MEUS_SUBORDINADOS}
    OR ${a}criado_por IN ${SQL_MEUS_SUBORDINADOS})`;
}

/** Mexe no projeto `p` (nome, situação, foto…) e o apaga: dono, chefe do dono, gerência. */
export const SQL_CONTEUDO_DO_PROJETO = `(@gerente = 1 OR p.dono_id = @eu OR ${sqlChefeDe("p.dono_id")})`;

const bit = (condicao: string) => `CASE WHEN ${condicao} THEN 1 ELSE 0 END`;

async function consultar<T>(
  eu: number,
  parametros: Record<string, { tipo: "guid" | "int" | "texto"; valor: unknown }>,
  corpo: string,
): Promise<T | undefined> {
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const req = pool.request().input("eu", sql.Int, eu);
  for (const [nome, p] of Object.entries(parametros)) {
    const tipo =
      p.tipo === "guid" ? sql.UniqueIdentifier : p.tipo === "int" ? sql.Int : sql.NVarChar(400);
    req.input(nome, tipo, p.valor);
  }
  const r = await req.query(`${SQL_QUEM_SOU}\n${SQL_PREPARA_SUBORDINADOS}\n${corpo}`);
  return r.recordset[0] as T | undefined;
}

export type PermissaoNaTarefa = {
  /** A tarefa existe (arquivada ou não). */
  existe: boolean;
  /** Ver e mexer no dia a dia. */
  ver: boolean;
  /** Título, descrição, pontos, "exigir comprovante" — e excluir. */
  conteudo: boolean;
};

/**
 * As tarefas de PROJETO que `eu` pode replanejar no Gantt, arrastando a barra (18/11/2026).
 *
 * A mesma regra da trava do prazo em `salvarTarefa`: muda o prazo e o início quem mexe no
 * conteúdo da tarefa (quem criou, a chefia, a gerência) ou é o responsável; quem só foi
 * mencionado, não. A tela só usa isto para não deixar arrastar (e dizer por quê): quem
 * decide de verdade continua sendo o `salvarTarefa`.
 */
export async function tarefasQuePodeReplanejar(eu: number): Promise<string[]> {
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const r = await pool.request().input("eu", sql.Int, eu).query(`${SQL_QUEM_SOU}
    ${SQL_PREPARA_SUBORDINADOS}
    SELECT t.id FROM gestor.tarefas t
     WHERE t.projeto_id IS NOT NULL AND t.arquivada_em IS NULL
       AND (${SQL_CONTEUDO_DA_TAREFA} OR t.responsavel_id = @eu);`);
  return (r.recordset as { id: string }[]).map((l) => String(l.id).toLowerCase());
}

export async function permissaoNaTarefa(eu: number, tarefaId: string): Promise<PermissaoNaTarefa> {
  const l = await consultar<{ ver: number; conteudo: number }>(
    eu,
    { t: { tipo: "guid", valor: tarefaId } },
    `SELECT ${bit(SQL_VE_A_TAREFA)} AS ver, ${bit(SQL_CONTEUDO_DA_TAREFA)} AS conteudo
       FROM gestor.tarefas t WHERE t.id = @t;`,
  );
  return { existe: !!l, ver: !!l?.ver, conteudo: !!l?.conteudo };
}

/**
 * Anexo: quem enviou pode tudo com ele. Fora isso, vale o dono do anexo —
 * a tarefa (direto ou pelo comentário), a conversa ou o projeto.
 *
 * O anexo de projeto é legível por todo mundo logado porque o projeto é: a
 * lista de projetos não tem recorte, e a foto dele aparece no selo das
 * subtarefas de quem nem é membro.
 */
export async function permissaoNoAnexo(
  eu: number,
  anexoId: string,
): Promise<{ existe: boolean; ver: boolean; remover: boolean }> {
  const tarefaDoAnexo = (condicao: string) => `ISNULL((
      SELECT ${bit(condicao)} FROM gestor.tarefas t
       WHERE t.id = CASE WHEN a.dono_tipo = 'tarefa' THEN a.dono_id
                         ELSE (SELECT c.tarefa_id FROM gestor.comentarios c WHERE c.id = a.dono_id) END), 0)`;
  /* Recorrente com "manter o histórico" (22/12/2026): quem vê uma ocorrência abre os arquivos das
     anteriores da mesma série, mesmo sem ter visto aquelas (decisão do usuário). Só para VER, e só
     o que a tela mostra: a de origem não arquivada, e uma POSTERIOR com a opção ligada. O índice
     IX_tarefas_serie atende a busca. */
  const pelaSerie = `ISNULL((
      SELECT TOP 1 1 FROM gestor.tarefas o
        JOIN gestor.tarefas t ON t.serie_id = o.serie_id AND t.criada_em > o.criada_em
       WHERE o.id = CASE WHEN a.dono_tipo = 'tarefa' THEN a.dono_id
                         ELSE (SELECT c.tarefa_id FROM gestor.comentarios c WHERE c.id = a.dono_id) END
         AND o.serie_id IS NOT NULL AND o.arquivada_em IS NULL
         AND t.manter_historico = 1 AND t.arquivada_em IS NULL
         AND t.criada_em <= SYSDATETIMEOFFSET()
         AND ${SQL_VE_A_TAREFA}), 0)`;
  const l = await consultar<{
    ver: number;
    remover: number;
    dono_tipo: string;
    dono_id: string;
    meu: number;
  }>(
    eu,
    { a: { tipo: "guid", valor: anexoId } },
    `SELECT a.dono_tipo, a.dono_id,
       CASE WHEN a.enviado_por = @eu THEN 1 ELSE 0 END AS meu,
       CASE WHEN a.enviado_por = @eu THEN 1
            WHEN a.dono_tipo IN ('tarefa', 'comentario') THEN
              CASE WHEN ${tarefaDoAnexo(SQL_VE_A_TAREFA)} = 1 THEN 1 ELSE ${pelaSerie} END
            WHEN a.dono_tipo = 'mensagem' THEN ISNULL((
              SELECT ${bit("m.de_pessoa_id = @eu OR m.para_pessoa_id = @eu")}
                FROM gestor.mensagens m WHERE m.id = a.dono_id), 0)
            WHEN a.dono_tipo = 'projeto' THEN 1
            -- Foto do mural (14/10/2026): o mural é da empresa toda. Sem
            -- consultar gestor.mural_posts aqui de propósito, para esta
            -- fechadura (de todos os anexos) não depender da migração do mural.
            WHEN a.dono_tipo = 'mural' THEN 1
            ELSE 0 END AS ver,
       CASE WHEN a.enviado_por = @eu THEN 1
            WHEN a.dono_tipo IN ('tarefa', 'comentario') THEN ${tarefaDoAnexo(SQL_CONTEUDO_DA_TAREFA)}
            WHEN a.dono_tipo = 'projeto' THEN ISNULL((
              SELECT ${bit(SQL_CONTEUDO_DO_PROJETO)}
                FROM gestor.projetos p WHERE p.id = a.dono_id), 0)
            WHEN a.dono_tipo = 'mural' THEN @gerente
            ELSE 0 END AS remover
       FROM gestor.anexos a WHERE a.id = @a;`,
  );
  /* Grupo do chat (08/12/2026): a foto e os anexos das mensagens. A regra mora
     em `chat-grupos.server`, numa consulta à parte — esta fechadura, que vale
     para TODOS os anexos, não cita as tabelas dos grupos (como o mural). Quem
     enviou já pode tudo pela regra de cima. */
  if (l && !l.meu && (l.dono_tipo === "grupo" || l.dono_tipo === "msg_grupo")) {
    const { permissaoNoAnexoDoGrupo } = await import("@/lib/chat-grupos.server");
    const p = await permissaoNoAnexoDoGrupo(eu, l.dono_tipo, String(l.dono_id));
    return { existe: true, ver: p.ver, remover: p.remover };
  }
  return { existe: !!l, ver: !!l?.ver, remover: !!l?.remover };
}

/**
 * Enxerga o dono de anexos — a tarefa, o comentário, a conversa ou o projeto.
 * Vale para listar os anexos de alguma coisa e para anexar nela.
 */
export async function podeVerDonoDeAnexo(eu: number, tipo: string, id: string): Promise<boolean> {
  /* O post do mural (14/10/2026) é visto por todos; basta existir. Consulta à
     parte, para o SQL abaixo não citar uma tabela que só existe depois da
     migração do mural. */
  if (tipo === "mural") {
    const { postVisivel } = await import("@/lib/mural.server");
    return postVisivel(id);
  }
  // Grupo do chat (08/12/2026): membro ativo de grupo vivo — ver `chat-grupos.server`.
  if (tipo === "grupo" || tipo === "msg_grupo") {
    const { permissaoNoAnexoDoGrupo } = await import("@/lib/chat-grupos.server");
    return (await permissaoNoAnexoDoGrupo(eu, tipo, id)).ver;
  }
  const l = await consultar<{ pode: number }>(
    eu,
    { tipo: { tipo: "texto", valor: tipo }, dono: { tipo: "guid", valor: id } },
    `SELECT CASE
       WHEN @tipo = N'tarefa' THEN ISNULL((
         SELECT ${bit(SQL_VE_A_TAREFA)} FROM gestor.tarefas t WHERE t.id = @dono), 0)
       WHEN @tipo = N'comentario' THEN ISNULL((
         SELECT ${bit(SQL_VE_A_TAREFA)} FROM gestor.comentarios c
           JOIN gestor.tarefas t ON t.id = c.tarefa_id WHERE c.id = @dono), 0)
       WHEN @tipo = N'mensagem' THEN ISNULL((
         SELECT ${bit("m.de_pessoa_id = @eu OR m.para_pessoa_id = @eu")}
           FROM gestor.mensagens m WHERE m.id = @dono), 0)
       WHEN @tipo = N'projeto' THEN 1
       ELSE 0 END AS pode;`,
  );
  return !!l?.pode;
}

/** Projeto: o conteúdo é do dono, do chefe dele e da gerência; os membros cuidam da lista de membros. */
export async function permissaoNoProjeto(
  eu: number,
  projetoId: string,
): Promise<{ existe: boolean; conteudo: boolean; membro: boolean }> {
  const l = await consultar<{ conteudo: number; membro: number }>(
    eu,
    { p: { tipo: "guid", valor: projetoId } },
    `SELECT ${bit(SQL_CONTEUDO_DO_PROJETO)} AS conteudo,
            ${bit("EXISTS (SELECT 1 FROM gestor.projeto_membros pm WHERE pm.projeto_id = p.id AND pm.pessoa_id = @eu)")} AS membro
       FROM gestor.projetos p WHERE p.id = @p;`,
  );
  return { existe: !!l, conteudo: !!l?.conteudo, membro: !!l?.membro };
}

/** Modelo de pack: quem criou, o chefe de quem criou e a gerência. */
export async function podeMexerNoModeloDePack(
  eu: number,
  modeloId: string,
): Promise<{ existe: boolean; pode: boolean }> {
  const l = await consultar<{ pode: number }>(
    eu,
    { m: { tipo: "guid", valor: modeloId } },
    `SELECT ${bit(`@gerente = 1 OR mp.criado_por = @eu OR ${sqlChefeDe("mp.criado_por")}`)} AS pode
       FROM gestor.modelos_de_pack mp WHERE mp.id = @m;`,
  );
  return { existe: !!l, pode: !!l?.pode };
}

/**
 * Meta: a gerência define qualquer uma. O supervisor define a da equipe — a
 * dele e a de quem responde a ele — e a do próprio setor. É a regra que a tela
 * de metas já aplicava; faltava valer aqui.
 */
export async function podeDefinirMeta(
  eu: number,
  escopo: string,
  escopoId: string,
): Promise<boolean> {
  const l = await consultar<{ pode: number }>(
    eu,
    { escopo: { tipo: "texto", valor: escopo }, escopo_id: { tipo: "texto", valor: escopoId } },
    `SELECT ${bit(`@gerente = 1
       OR (@escopo = N'user' AND (${sqlChefeDe("TRY_CONVERT(INT, @escopo_id)")}
            OR (TRY_CONVERT(INT, @escopo_id) = @eu AND @papel_eu = N'supervisor')))
       OR (@escopo = N'sector' AND @papel_eu = N'supervisor' AND @escopo_id = @setor_eu)`)} AS pode;`,
  );
  return !!l?.pode;
}
