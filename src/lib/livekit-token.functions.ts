import { createServerFn } from "@tanstack/react-start";
import { isDiretoriaRoom } from "@/lib/rooms";

type RoomCallStatus = "ringing" | "accepted" | "declined" | "missed";

/* ---------- Tradução das situações ----------

   O banco fala português, como todo o schema `gestor`. O app fala inglês, e
   `RoomCallStatus` atravessa dezenas de componentes. Traduzir na fronteira, em
   um lugar só, sai mais barato que renomear o tipo por toda a interface — e
   deixa a coluna legível para quem abrir o banco sem conhecer o código.

   Os `Record` completos, e não um `if`, para o TypeScript reclamar se alguém
   acrescentar uma situação e esquecer do outro lado. */
const SITUACAO_NO_BANCO: Record<RoomCallStatus, string> = {
  ringing: "tocando",
  accepted: "aceita",
  declined: "recusada",
  missed: "perdida",
};
const SITUACAO_NO_APP: Record<string, RoomCallStatus> = {
  tocando: "ringing",
  aceita: "accepted",
  recusada: "declined",
  perdida: "missed",
};

/** Situação de pedido de entrada: o app usa pending/approved/denied. */
const PEDIDO_NO_BANCO = { pending: "esperando", approved: "aceito", denied: "recusado" } as const;
const PEDIDO_NO_APP: Record<string, "pending" | "approved" | "denied"> = {
  esperando: "pending",
  aceito: "approved",
  recusado: "denied",
};

/**
 * Uma linha de `gestor.chamadas` na forma que a interface espera.
 *
 * Duas diferenças entre banco e app, as duas invisíveis se ficarem soltas:
 * a situação está em português, e as pessoas são `INT` — enquanto `User.id` é
 * string em toda a interface. Um `===` entre 467 e "467" é falso, e nada
 * avisaria: a chamada simplesmente não tocaria.
 */
type LinhaChamada = {
  id: string;
  room_name: string;
  room_label: string;
  status: string;
  created_at: Date;
};
type LinhaRecebida = LinhaChamada & { caller_user_id: number; target_user_id: number };
type LinhaEnviada = LinhaChamada & { target_user_id: number; handled_at: Date | null };

/* O driver devolve `Date`; a interface tipa esses campos como string e faz
   `new Date(...)` neles. Antes isso passava porque o `recordset` era `any` e o
   TypeScript não comparava nada — a conversão acontecia por acidente, na
   serialização da resposta. Convertendo aqui, ela deixa de depender de como o
   framework serializa e passa a ser ISO 8601 explícito. */
const iso = (d: Date | string | null): string | null =>
  d === null ? null : d instanceof Date ? d.toISOString() : String(d);

/** Chamada recebida (ou recém-criada): as duas pontas viram texto. */
function recebidaParaApp(c: LinhaRecebida) {
  return {
    ...c,
    caller_user_id: String(c.caller_user_id),
    target_user_id: String(c.target_user_id),
    status: SITUACAO_NO_APP[c.status] ?? c.status,
    created_at: iso(c.created_at) as string,
  };
}

/** Atualização de chamada feita: só o destino vem na consulta. */
function enviadaParaApp(c: LinhaEnviada) {
  return {
    ...c,
    target_user_id: String(c.target_user_id),
    status: SITUACAO_NO_APP[c.status] ?? c.status,
    created_at: iso(c.created_at) as string,
    handled_at: iso(c.handled_at),
  };
}

const sanitizeUserId = (value: unknown) => {
  if (typeof value !== "string") throw new Error("Usuário inválido");
  const id = value.trim().slice(0, 80);
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Usuário inválido");
  return id;
};

/**
 * Id de outra pessoa como número.
 *
 * As tabelas do `gestor` guardam pessoa em `INT`. Quem vem do cliente ainda
 * chega como texto (o `User.id` do app é string), então a conversão acontece
 * aqui, com a recusa explícita — e não com um `Number()` que viraria `NaN`
 * silencioso dentro da consulta.
 */
const pessoaAlvo = (value: unknown): number => {
  const n = Number(sanitizeUserId(value));
  if (!Number.isInteger(n) || n <= 0) throw new Error("Usuário inválido");
  return n;
};

const sanitizeRoomName = (value: unknown) => {
  if (typeof value !== "string") throw new Error("Sala inválida");
  const roomName = value.trim().slice(0, 64);
  if (!roomName || !/^[a-zA-Z0-9_-]+$/.test(roomName)) throw new Error("Nome de sala inválido");
  return roomName;
};

const sanitizeRoomLabel = (value: unknown, fallback: string) => {
  const label = typeof value === "string" ? value.trim().slice(0, 80) : "";
  return label || fallback;
};

/**
 * O LiveKit respondeu "essa sala não existe" — para ele, sala vazia some.
 * Qualquer outro erro (fora do ar, limite de requisições estourado) é NÃO
 * SABER, e não pode ser lido como sala vazia.
 */
function salaNaoExiste(e: unknown): boolean {
  const msg =
    String((e as { code?: string })?.code ?? "") + " " + String((e as Error)?.message ?? "");
  return /not[_ ]?found|does not exist/i.test(msg);
}

export const getLiveKitToken = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; identity: string; name: string }) => {
    if (!input || typeof input.roomName !== "string" || typeof input.identity !== "string") {
      throw new Error("Parâmetros inválidos");
    }
    const roomName = input.roomName.trim().slice(0, 64);
    const identity = input.identity.trim().slice(0, 64);
    const name = (input.name ?? identity).trim().slice(0, 64);
    if (!roomName || !identity) throw new Error("Sala e identidade são obrigatórios");
    if (!/^[a-zA-Z0-9_-]+$/.test(roomName)) throw new Error("Nome de sala inválido");
    // `userId` saiu daqui — era a chave da sala privada, escolhida por quem
    // pedia o token. `identity` e `name` continuam vindo do cliente: eles são
    // só rótulo dentro da videochamada, não decidem entrada.
    return { roomName, identity, name };
  })
  .handler(async ({ data }) => {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const url = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !url) {
      throw new Error("LiveKit não configurado no servidor");
    }
    /* Sessão SEMPRE, e a identidade sai dela (auditoria de 08/10/2026).
       Antes a sessão só era pedida na sala privada, e identidade e nome
       vinham do navegador: sem login, qualquer um entrava numa sala aberta
       com o nome de outra pessoa — e uma identidade repetida derruba a de
       verdade. O convidado por link não passa aqui: tem `getGuestToken`,
       com assinatura própria.

       O formato "<id>-<nome>" continua: o app lê o id antes do hífen (a
       presença nas salas, as atas). Só que o id agora é o da sessão, e o
       nome, o do cadastro. */
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { getPool, sql, isRoomMember, getRoomIsPrivate } =
      await import("@/integrations/db.server");
    const pool = await getPool();
    // A diretoria é sempre privada, como em `getRoomAccess` — mesmo que a
    // marca da sala tenha sido zerada.
    const isPrivate =
      isDiretoriaRoom(data.roomName) || (await getRoomIsPrivate(pool, data.roomName));
    if (isPrivate && !(await isRoomMember(pool, data.roomName, eu))) {
      throw new Error("Sala privada: peça para entrar antes.");
    }
    const perfil = await pool
      .request()
      .input("eu", sql.Int, eu)
      .query(`SELECT nome FROM gestor.perfis WHERE pessoa_id=@eu`);
    const nomeDoCadastro = (
      perfil.recordset[0] as { nome: string | null } | undefined
    )?.nome?.trim();
    const nome = (nomeDoCadastro || data.name).slice(0, 64);
    const identidade = `${eu}-${nome.replace(/\s+/g, "_")}`.slice(0, 64);

    const { AccessToken } = await import("livekit-server-sdk");
    const at = new AccessToken(apiKey, apiSecret, {
      identity: identidade,
      name: nome,
      ttl: 60 * 60 * 4, // 4 horas
    });
    at.addGrant({
      room: data.roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();
    return { token, url, roomName: data.roomName };
  });

export const listRoomsPresence = createServerFn({ method: "POST" })
  .validator((input: { rooms: string[] }) => {
    if (!input || !Array.isArray(input.rooms)) throw new Error("rooms inválido");
    const rooms = input.rooms
      .filter((r) => typeof r === "string" && /^[a-zA-Z0-9_-]+$/.test(r))
      .slice(0, 30);
    return { rooms };
  })
  .handler(async ({ data }) => {
    /* A barra lateral pergunta pelas mesmas salas que a tela de salas e o "em
       ligação" do app inteiro, então lê a mesma resposta guardada (ver
       `salasCompartilhadas`). Antes era uma chamada à API do LiveKit por sala,
       por pessoa, a cada 6 s: ~90 por minuto para cada um com o app aberto. O
       projeto tem 1.000 por minuto, e só isto o estourava (30/11/2026).

       Continua devolvendo só a sala principal de cada setor, como antes. */
    const { bySector } = await salasCompartilhadas(data.rooms);
    const presence: Record<string, { identity: string; name: string }[]> = {};
    for (const room of data.rooms) {
      presence[room] = bySector[room]?.find((s) => s.name === room)?.participants ?? [];
    }
    return { presence };
  });

export const listSectorRooms = createServerFn({ method: "POST" })
  .validator((input: { sectors: string[] }) => {
    if (!input || !Array.isArray(input.sectors)) throw new Error("sectors inválido");
    const sectors = input.sectors
      .filter((s) => typeof s === "string" && /^[a-zA-Z0-9_-]+$/.test(s))
      .slice(0, 30);
    return { sectors };
  })
  .handler(async ({ data }) => salasCompartilhadas(data.sectors));

/**
 * A mesma resposta para todo mundo, porque todas as abas mandam a mesma lista
 * de setores. Uma busca serve a todos por 2 s (ver `cache-compartilhado.server`).
 * Antes, por pessoa e a cada 5 s, era uma consulta ao banco POR SETOR e uma
 * chamada à API do LiveKit por sala.
 *
 * A chave depende da lista: a tela de salas, o "em ligação" e a barra lateral
 * mandam todos `DEPARTMENT_ROOMS` na mesma ordem, e por isso dividem a busca.
 */
async function salasCompartilhadas(sectors: string[]) {
  const { compartilhado } = await import("@/lib/cache-compartilhado.server");
  return compartilhado(`salas:${sectors.join(",")}`, 2_000, () => salasDosSetores(sectors));
}

/** As salas de cada setor, com quem está nelas e quem fala — ver `listSectorRooms`. */
async function salasDosSetores(sectors: string[]) {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const wsUrl = process.env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !wsUrl) {
    throw new Error("LiveKit não configurado no servidor");
  }
  const httpUrl = wsUrl.replace(/^wss:\/\//, "https://").replace(/^ws:\/\//, "http://");
  const { RoomServiceClient } = await import("livekit-server-sdk");
  const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);
  /* As salas que existem agora no LiveKit, numa chamada só. Sala fora desta
     lista está vazia (o LiveKit fecha a sala que esvazia) e não precisa de uma
     pergunta própria. Antes cada sala principal era perguntada a cada rodada,
     mesmo vazia: 9 chamadas ou mais, contra o limite de 1.000 por minuto do
     projeto (30/11/2026).

     Se a lista falhar, `null`, e cada sala é perguntada como antes: "não sei
     quais existem" não é "nenhuma existe". */
  let liveRooms: Set<string> | null;
  try {
    liveRooms = new Set((await svc.listRooms()).map((r) => r.name));
  } catch {
    liveRooms = null;
  }

  // As salas de cada setor: a principal e as numeradas que estão no ar.
  const salasPorSetor = new Map<string, string[]>();
  for (const sector of sectors) {
    const matches = new Set<string>([sector]);
    const re = new RegExp(`^${sector}(?:-([2-9]|[1-9][0-9]))?$`);
    for (const r of liveRooms ?? []) if (re.test(r)) matches.add(r);
    salasPorSetor.set(
      sector,
      Array.from(matches).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true })),
    );
  }

  /* O estado de TODAS as salas numa consulta só (IN dinâmico e parametrizado).
     Era uma por setor, e cada setor é uma consulta a mais por pessoa. */
  const todas = [...new Set([...salasPorSetor.values()].flat())];
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const req = pool.request();
  const placeholders = todas.map((n, i) => {
    req.input(`n${i}`, sql.NVarChar, n);
    return `@n${i}`;
  });
  /* Na mesma ida ao banco, as salas da Diretoria com convite ou pedido para
     entrar de mais de 2 minutos: são as candidatas à limpeza do fim (ver lá).
     Uma consulta a mais aqui custaria uma volta ao banco a cada 2 s. */
  req.input("convite_ms", sql.Int, SALA_VAZIA_REABRE_EM_MS);
  const lido =
    placeholders.length > 0
      ? await req.query(
          `SELECT sala AS room_name, privada AS is_private, atualizada_em AS updated_at
             FROM gestor.salas WHERE sala IN (${placeholders.join(",")});
           SELECT sala FROM gestor.sala_participantes
            WHERE (sala = N'diretoria' OR sala LIKE N'diretoria-%')
              AND entrou_em < DATEADD(millisecond, -@convite_ms, SYSDATETIMEOFFSET())
           UNION
           SELECT sala FROM gestor.sala_pedidos_de_entrada
            WHERE (sala = N'diretoria' OR sala LIKE N'diretoria-%')
              AND em < DATEADD(millisecond, -@convite_ms, SYSDATETIMEOFFSET());`,
        )
      : null;
  const recordsets = (lido?.recordsets ?? []) as unknown as unknown[][];
  const states = (recordsets[0] ?? []) as {
    room_name: string;
    is_private: boolean;
    updated_at: Date | null;
  }[];
  const diretoriaComConvite = ((recordsets[1] ?? []) as { sala: string }[]).map((l) => l.sala);

  const privacyMap = new Map<string, boolean>(states.map((s) => [s.room_name, !!s.is_private]));
  const now = Date.now();
  // Quem está falando vem da memória — ver `locutores-das-salas.server`.
  const { locutoresDe } = await import("@/lib/locutores-das-salas.server");
  const speakersMap = new Map<string, string[]>();
  for (const sala of todas) {
    const l = locutoresDe(sala);
    if (l) speakersMap.set(sala, l);
  }

  const bySector: Record<
    string,
    {
      name: string;
      isPrivate: boolean;
      participants: { identity: string; name: string }[];
      activeSpeakers: string[];
    }[]
  > = {};
  const semResposta = new Set<string>();

  await Promise.all(
    sectors.map(async (sector) => {
      const names = salasPorSetor.get(sector) ?? [];
      bySector[sector] = await Promise.all(
        names.map(async (name) => {
          /* Fora da lista do LiveKit, vazia — a não ser a sala privada: essa
             é reaberta logo abaixo quando está vazia, e reabrir apaga a lista
             de membros. Para ela, a confirmação continua vindo da própria
             sala, como antes. Custa pouco: privada e vazia, ela é reaberta em
             até 2 minutos e sai desta conta. */
          const perguntar =
            liveRooms === null ||
            liveRooms.has(name) ||
            ((privacyMap.get(name) ?? false) && !isDiretoriaRoom(name));
          if (!perguntar) {
            return {
              name,
              isPrivate: privacyMap.get(name) ?? false,
              participants: [],
              activeSpeakers: speakersMap.get(name) ?? [],
            };
          }
          try {
            const parts = await svc.listParticipants(name);
            return {
              name,
              isPrivate: privacyMap.get(name) ?? false,
              participants: parts.map((p) => ({
                identity: p.identity,
                name: p.name || p.identity,
              })),
              activeSpeakers: speakersMap.get(name) ?? [],
            };
          } catch (e) {
            // "Sala não existe" é sala vazia; qualquer outro erro é não saber —
            // e sala que não se sabe se está vazia não é reaberta.
            if (!salaNaoExiste(e)) semResposta.add(name);
            return {
              name,
              isPrivate: privacyMap.get(name) ?? false,
              participants: [],
              activeSpeakers: speakersMap.get(name) ?? [],
            };
          }
        }),
      );
    }),
  );

  /* Sala privada que esvaziou volta a ser aberta (26/10/2026: "está
     restringindo as salas sozinha"). Nada desfazia a marca quando a reunião
     acabava, e a sala ficava RESTRITA para sempre, para quem chegasse depois.
     Os 2 minutos poupam quem acabou de trancar e ainda está entrando, ou quem
     caiu e está voltando. A diretoria é sempre privada e não entra aqui. */
  const atualizadaEm = new Map(
    states.map((s) => [s.room_name, s.updated_at ? new Date(s.updated_at).getTime() : 0]),
  );
  const paraAbrir = Object.values(bySector)
    .flat()
    .filter(
      (r) =>
        r.isPrivate &&
        r.participants.length === 0 &&
        !semResposta.has(r.name) &&
        !isDiretoriaRoom(r.name) &&
        now - (atualizadaEm.get(r.name) ?? 0) > SALA_VAZIA_REABRE_EM_MS,
    );
  if (paraAbrir.length) {
    try {
      const reabrir = pool.request();
      const marcas = paraAbrir.map((r, i) => {
        reabrir.input(`r${i}`, sql.NVarChar, r.name);
        return `@r${i}`;
      });
      const lista = marcas.join(",");
      await reabrir.query(
        `UPDATE gestor.salas SET privada=0, atualizada_em=SYSDATETIMEOFFSET()
          WHERE privada=1 AND sala IN (${lista});
         DELETE FROM gestor.sala_pedidos_de_entrada WHERE sala IN (${lista});
         DELETE FROM gestor.sala_participantes WHERE sala IN (${lista});`,
      );
      for (const r of paraAbrir) r.isPrivate = false;
    } catch (e) {
      console.warn("[salas] não reabri as salas vazias:", (e as Error)?.message);
    }
  }

  /* Diretoria: o convite vale para a reunião (22/12/2026). Com a sala vazia,
     a lista de convidados e os pedidos para entrar são apagados, como nas
     outras salas privadas quando reabrem. A diferença é que ela continua
     privada, e os gerentes não dependem da lista (`isRoomMember`).

     Os 2 minutos poupam o convite recém-feito, com o gerente ainda entrando.
     Só se limpa sala que se SABE vazia: sem a lista do LiveKit, ou sem
     resposta dele para a sala, nada é apagado. A "diretoria-2" vazia não está
     em `bySector`, que só traz as numeradas no ar, e por isso "fora do ar"
     conta como vazia. */
  const noAr = liveRooms;
  if (diretoriaComConvite.length > 0 && noAr) {
    const pessoasNaSala = new Map(
      Object.values(bySector)
        .flat()
        .map((r) => [r.name, r.participants.length]),
    );
    const vazias = diretoriaComConvite.filter(
      (sala) => !semResposta.has(sala) && (!noAr.has(sala) || pessoasNaSala.get(sala) === 0),
    );
    if (vazias.length > 0) {
      try {
        const limpar = pool.request();
        limpar.input("convite_ms", sql.Int, SALA_VAZIA_REABRE_EM_MS);
        const lista = vazias
          .map((sala, i) => {
            limpar.input(`d${i}`, sql.NVarChar, sala);
            return `@d${i}`;
          })
          .join(",");
        await limpar.query(
          `DELETE FROM gestor.sala_participantes
            WHERE sala IN (${lista})
              AND entrou_em < DATEADD(millisecond, -@convite_ms, SYSDATETIMEOFFSET());
           DELETE FROM gestor.sala_pedidos_de_entrada
            WHERE sala IN (${lista})
              AND em < DATEADD(millisecond, -@convite_ms, SYSDATETIMEOFFSET());`,
        );
      } catch (e) {
        console.warn("[salas] não limpei os convites da diretoria:", (e as Error)?.message);
      }
    }
  }
  return { bySector };
}

/** Sala privada vazia por mais que isto volta a ser aberta (ver `salasDosSetores`). */
const SALA_VAZIA_REABRE_EM_MS = 2 * 60_000;

/* As respostas compartilhadas das sondagens de chamada — ver
   `cache-compartilhado.server`. Quem grava uma chamada (ligar, atender,
   recusar) descarta a resposta guardada, e a sondagem seguinte já a lê nova. */
const CHAVE_TOCANDO = "chamadas:tocando";
const CHAVE_RESPONDIDAS = "chamadas:respondidas";

export const createRoomCall = createServerFn({ method: "POST" })
  .validator((input: { targetUserId: string; roomName: string; roomLabel: string }) => {
    // `callerUserId` saiu: era quem aparecia chamando, escolhido por quem
    // chamava. Dava para tocar o telefone de alguém no nome de outra pessoa.
    const targetUserId = pessoaAlvo(input?.targetUserId);
    const roomName = sanitizeRoomName(input?.roomName);
    const roomLabel = sanitizeRoomLabel(input?.roomLabel, roomName);
    return { targetUserId, roomName, roomLabel };
  })
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    if (eu === data.targetUserId) throw new Error("Você não pode chamar você mesmo");

    const { getPool, sql, expireStaleCalls } = await import("@/integrations/db.server");
    const pool = await getPool();
    await expireStaleCalls(pool);

    const res = await pool
      .request()
      .input("de", sql.Int, eu)
      .input("para", sql.Int, data.targetUserId)
      .input("sala", sql.NVarChar, data.roomName)
      .input("rotulo", sql.NVarChar, data.roomLabel)
      .query(
        // Os apelidos no SELECT devolvem os nomes que a interface já espera —
        // é o que evita renomear campo em uma dúzia de componentes.
        `INSERT INTO gestor.chamadas (de_pessoa_id, para_pessoa_id, sala, sala_rotulo)
         OUTPUT INSERTED.id,
                INSERTED.de_pessoa_id   AS caller_user_id,
                INSERTED.para_pessoa_id AS target_user_id,
                INSERTED.sala           AS room_name,
                INSERTED.sala_rotulo    AS room_label,
                INSERTED.situacao       AS status,
                INSERTED.em             AS created_at
         VALUES (@de, @para, @sala, @rotulo)`,
      );
    const call = res.recordset[0];
    if (!call) throw new Error("Não foi possível chamar essa pessoa agora");
    const { esquecer } = await import("@/lib/cache-compartilhado.server");
    esquecer(CHAVE_TOCANDO);
    // Duas traduções na saída: a situação volta para o termo do app, e os ids
    // voltam para texto — `User.id` é string em toda a interface, e comparar
    // número com texto falharia em silêncio num `===`.
    return { call: recebidaParaApp(call) };
  });

export const listIncomingRoomCalls = createServerFn({ method: "POST" }).handler(async () => {
  // `userId` saiu: ele escolhia de quem eram as chamadas recebidas. Dava para
  // ver quem está ligando para quem, em tempo real.
  const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
  const eu = await pessoaDaSessao();

  /* As chamadas tocando de TODO mundo, numa consulta só, guardada por 1 s (ver
     `cache-compartilhado.server`); cada pessoa fica com as suas. Era uma
     consulta por pessoa a cada 1,5 s, mais o UPDATE de expirar — que aqui não
     faz falta, porque a janela de 45 s no próprio SQL já deixa de fora a que
     venceu. Quem precisa da "perdida" gravada é quem ligou, em
     `listOutgoingRoomCallUpdates`. */
  const { compartilhado } = await import("@/lib/cache-compartilhado.server");
  const tocando = await compartilhado(CHAVE_TOCANDO, 1_000, async () => {
    const { getPool } = await import("@/integrations/db.server");
    const pool = await getPool();
    const res = await pool.request().query(
      `SELECT id,
              de_pessoa_id   AS caller_user_id,
              para_pessoa_id AS target_user_id,
              sala           AS room_name,
              sala_rotulo    AS room_label,
              situacao       AS status,
              em             AS created_at
         FROM gestor.chamadas
        WHERE situacao='tocando'
          AND em >= DATEADD(second, -45, SYSDATETIMEOFFSET())
        ORDER BY em DESC`,
    );
    return (res.recordset ?? []) as LinhaRecebida[];
  });
  return {
    calls: tocando
      .filter((c) => c.target_user_id === eu)
      .slice(0, 3)
      .map(recebidaParaApp),
  };
});

export const updateRoomCallStatus = createServerFn({ method: "POST" })
  .validator((input: { callId: string; status: RoomCallStatus }) => {
    if (!input || typeof input.callId !== "string") throw new Error("Chamada inválida");
    const callId = input.callId.trim();
    /* Qualquer GUID, sem exigir versão nem variante. O id de `gestor.chamadas`
       nasce de NEWSEQUENTIALID(), que não segue esses bits ("...-F111-A6AA-..."),
       e a regra estrita de antes recusava TODO atender e recusar: a chamada
       seguia tocando até expirar, e quem ligou recebia "não atendeu". Quem
       protege a chamada alheia é o `para_pessoa_id=@uid` do UPDATE. */
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(callId)) {
      throw new Error("Chamada inválida");
    }
    const allowed: RoomCallStatus[] = ["accepted", "declined", "missed"];
    if (!allowed.includes(input.status)) throw new Error("Status inválido");
    // `userId` saiu: ele dizia quem estava atendendo. Dava para recusar a
    // chamada que tocava no telefone de outra pessoa.
    return { callId, status: input.status };
  })
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    // O `para_pessoa_id=@uid` no WHERE continua sendo a trava — agora com um
    // @uid que o cliente não escolhe.
    //
    // Responde a LIGAÇÃO, não só o convite: todos os que ainda tocam da mesma
    // pessoa para a mesma sala, como a tela os agrupa. Um convite que chegasse
    // entre a última sondagem e o clique ficaria de fora e voltaria a tocar
    // logo depois de atender.
    await pool
      .request()
      .input("id", sql.UniqueIdentifier, data.callId)
      .input("uid", sql.Int, eu)
      .input("situacao", sql.NVarChar, SITUACAO_NO_BANCO[data.status])
      .query(
        `UPDATE c
            SET situacao=@situacao, respondida_em=SYSDATETIMEOFFSET()
           FROM gestor.chamadas c
           JOIN gestor.chamadas alvo
             ON alvo.id=@id AND alvo.para_pessoa_id=@uid
          WHERE c.para_pessoa_id=@uid AND c.situacao='tocando'
            AND c.de_pessoa_id=alvo.de_pessoa_id AND c.sala=alvo.sala`,
      );
    const { esquecer } = await import("@/lib/cache-compartilhado.server");
    esquecer(CHAVE_TOCANDO);
    esquecer(CHAVE_RESPONDIDAS);
    return { ok: true };
  });

export const listOutgoingRoomCallUpdates = createServerFn({ method: "POST" })
  .validator((input: { sinceIso?: string }) => {
    // `userId` saiu: ele escolhia de quem eram as chamadas feitas.
    const sinceIso =
      typeof input?.sinceIso === "string" && !Number.isNaN(Date.parse(input.sinceIso))
        ? input.sinceIso
        : new Date(Date.now() - 120_000).toISOString();
    return { sinceIso };
  })
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    /* As chamadas respondidas nos últimos 3 minutos, de TODO mundo, numa
       consulta só guardada por 1 s (ver `cache-compartilhado.server`); cada
       pessoa fica com as que ela fez. Quem sonda a cada 1,5 s não precisa de
       mais que 3 minutos para trás: o que for mais velho ele já viu. */
    const { compartilhado } = await import("@/lib/cache-compartilhado.server");
    const respondidas = await compartilhado(CHAVE_RESPONDIDAS, 1_000, async () => {
      const { getPool, expireStaleCalls } = await import("@/integrations/db.server");
      const pool = await getPool();
      await expireStaleCalls(pool);
      const res = await pool.request().query(
        `SELECT id,
                de_pessoa_id,
                para_pessoa_id AS target_user_id,
                sala           AS room_name,
                sala_rotulo    AS room_label,
                situacao       AS status,
                respondida_em  AS handled_at,
                em             AS created_at
           FROM gestor.chamadas
          WHERE situacao IN ('aceita','recusada','perdida')
            AND respondida_em >= DATEADD(minute, -3, SYSDATETIMEOFFSET())
          ORDER BY respondida_em DESC`,
      );
      return (res.recordset ?? []) as (LinhaEnviada & { de_pessoa_id: number })[];
    });
    const desde = new Date(data.sinceIso).getTime();
    return {
      calls: respondidas
        .filter((c) => c.de_pessoa_id === eu && !!c.handled_at && c.handled_at.getTime() >= desde)
        .slice(0, 10)
        .map(({ de_pessoa_id: _quemLigou, ...c }) => enviadaParaApp(c)),
    };
  });

export const purgeAllRooms = createServerFn({ method: "POST" }).handler(async () => {
  /* Só a gerência, e só logada. Esta função derruba TODAS as chamadas e
     torna públicas todas as salas privadas — diretoria inclusive. Ela não
     pedia nem login: qualquer um que chamasse o endereço fazia isso
     (auditoria de 08/10/2026). */
  const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
  const eu = await pessoaDaSessao();
  const { papelEsetor } = await import("@/lib/perfil.functions");
  if ((await papelEsetor(eu)).papel !== "gerente") {
    throw new Error("Só a gerência pode fechar todas as salas");
  }
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const wsUrl = process.env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !wsUrl) throw new Error("LiveKit não configurado");
  const httpUrl = wsUrl.replace(/^wss:\/\//, "https://").replace(/^ws:\/\//, "http://");
  const { RoomServiceClient } = await import("livekit-server-sdk");
  const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);
  const rooms = await svc.listRooms();
  const names = rooms.map((r) => r.name);
  await Promise.all(
    names.map(async (n) => {
      try {
        await svc.deleteRoom(n);
      } catch {
        /* ignore */
      }
    }),
  );
  const { getPool } = await import("@/integrations/db.server");
  const pool = await getPool();
  await pool.request().query(`DELETE FROM gestor.sala_pedidos_de_entrada`);
  await pool.request().query(`DELETE FROM gestor.sala_participantes`);
  await pool
    .request()
    .query(`UPDATE gestor.salas SET privada=0, atualizada_em=SYSDATETIMEOFFSET()`);
  return { deleted: names };
});

/* ---------- Encerrar a ligação para todos ----------

   "Sair" tira só quem clicou: quem esqueceu a ligação aberta continuava na
   sala, de câmera e microfone ligados, até alguém perceber. "Encerrar" tira
   todo mundo.

   Quem está com a versão nova do app sai sozinho, avisado pelo canal de dados
   da sala (ver `CallContents`), e é isso que dá a quem escreve a ata a chance
   de salvá-la antes de sair. O servidor é a garantia para o resto: aba de uma
   versão antiga, app travado, computador sem ninguém na frente. */

/** Tempo para cada um sair por conta própria antes de o servidor tirar. */
const ENCERRAR_TIRA_EM_MS = 5_000;
/** Quem escreve a ata tem mais tempo: ela é salva antes de a pessoa sair. */
const ENCERRAR_TIRA_QUEM_ESCREVE_A_ATA_EM_MS = 3 * 60_000;

export const encerrarLigacao = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; escritorDaAta?: string | null }) => ({
    roomName: sanitizeRoomName(input?.roomName),
    escritorDaAta:
      typeof input?.escritorDaAta === "string" && input.escritorDaAta
        ? input.escritorDaAta.slice(0, 64)
        : null,
  }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const wsUrl = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !wsUrl) throw new Error("LiveKit não configurado");
    const httpUrl = wsUrl.replace(/^wss:\/\//, "https://").replace(/^ws:\/\//, "http://");
    const { RoomServiceClient } = await import("livekit-server-sdk");
    const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);

    let presentes: { identity: string; sid: string }[];
    try {
      presentes = (await svc.listParticipants(data.roomName)).map((p) => ({
        identity: p.identity,
        sid: p.sid,
      }));
    } catch (e) {
      /* Sala que já não existe no LiveKit (ele fecha a sala vazia sozinho) é
         ligação já encerrada: não há ninguém para tirar, e responder com erro
         deixava a tela de quem clicou presa na confirmação (26/10/2026). Só
         outro erro (o LiveKit fora do ar) ainda é erro de verdade. */
      if (salaNaoExiste(e)) return { pessoas: 0 };
      throw new Error("Não consegui falar com o servidor de chamadas. Tente de novo em instantes.");
    }
    // Só quem está na ligação a encerra. A identidade no LiveKit é "<id>-<nome>".
    if (!presentes.some((p) => Number((p.identity || "").split("-")[0]) === eu)) {
      throw new Error("Só quem está na ligação pode encerrá-la.");
    }

    /* Tira só quem continua na MESMA conexão de quando se clicou. O `sid` muda
       a cada entrada: quem sair e voltar para outra reunião na mesma sala não é
       tirado por esta. */
    const tirar = async (quem: { identity: string; sid: string }[]) => {
      if (!quem.length) return;
      const sids = new Set(quem.map((q) => q.sid));
      try {
        const agora = await svc.listParticipants(data.roomName);
        await Promise.all(
          agora
            .filter((p) => sids.has(p.sid))
            .map((p) => svc.removeParticipant(data.roomName, p.identity).catch(() => {})),
        );
      } catch {
        /* a sala já fechou: não sobrou ninguém para tirar */
      }
    };
    const escreveAAta = (p: { identity: string }) =>
      !!data.escritorDaAta && p.identity === data.escritorDaAta;
    setTimeout(() => void tirar(presentes.filter((p) => !escreveAAta(p))), ENCERRAR_TIRA_EM_MS);
    setTimeout(
      () => void tirar(presentes.filter(escreveAAta)),
      ENCERRAR_TIRA_QUEM_ESCREVE_A_ATA_EM_MS,
    );
    return { pessoas: presentes.length };
  });

// ================= Room privacy / membership / knocks =================

export const getRoomAccess = createServerFn({ method: "POST" })
  .validator((input: { roomName: string }) => ({
    roomName: sanitizeRoomName(input?.roomName),
  }))
  .handler(async ({ data }) => {
    // `userId` saiu: esta função responde "posso entrar?" E, quando a sala
    // privada está vazia, ADMITE quem perguntou. Com o id vindo do cliente, era
    // possível admitir outra pessoa — ou a si mesmo em nome dela.
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, isRoomMember, getRoomIsPrivate, setRoomStatePrivacy, upsertMember } =
      await import("@/integrations/db.server");
    const pool = await getPool();
    const forcePrivate = isDiretoriaRoom(data.roomName);
    let isPrivateState = await getRoomIsPrivate(pool, data.roomName);
    const member = await isRoomMember(pool, data.roomName, eu);

    // Salas de diretoria são sempre privadas e precisam de linha em room_state.
    if (forcePrivate && !isPrivateState) {
      await setRoomStatePrivacy(pool, data.roomName, true, eu);
      isPrivateState = true;
    }
    const isPrivate = forcePrivate || !!isPrivateState;

    /* Sala privada e vazia: admite o primeiro a chegar como membro.
       A Diretoria não (22/12/2026): lá entram os gerentes, que `isRoomMember`
       já conta como membros, e quem eles convidam. Os outros batem na porta.
       Era esta linha que tinha posto dez pessoas de outros setores na lista
       dela, cada uma por ter chegado com a sala vazia. */
    if (isPrivate && !member && !forcePrivate) {
      const apiKey = process.env.LIVEKIT_API_KEY;
      const apiSecret = process.env.LIVEKIT_API_SECRET;
      const wsUrl = process.env.LIVEKIT_URL;
      let empty = true;
      if (apiKey && apiSecret && wsUrl) {
        const httpUrl = wsUrl.replace(/^wss:\/\//, "https://").replace(/^ws:\/\//, "http://");
        const { RoomServiceClient } = await import("livekit-server-sdk");
        const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);
        try {
          const parts = await svc.listParticipants(data.roomName);
          empty = !parts || parts.length === 0;
        } catch (e) {
          /* "Sala não existe" é sala vazia. Qualquer outro erro é não saber, e
             na dúvida a sala privada não admite ninguém. Antes todo erro
             contava como sala vazia: com o limite da API do LiveKit estourado
             (30/11/2026), quem pedisse entrava como membro — na diretoria
             inclusive. A tela da sala fica em "verificando" e tenta de novo. */
          if (!salaNaoExiste(e)) {
            throw new Error(
              "Não consegui falar com o servidor de chamadas. Tente de novo em instantes.",
            );
          }
        }
      }
      if (empty) {
        await upsertMember(pool, data.roomName, eu, eu);
        return { isPrivate, isMember: true, canJoin: true, pin: null, hasPin: false };
      }
    }
    return {
      isPrivate,
      isMember: member,
      canJoin: !isPrivate || member,
      pin: null,
      hasPin: false,
    };
  });

export const setRoomPrivacy = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; isPrivate: boolean }) => ({
    roomName: sanitizeRoomName(input?.roomName),
    isPrivate: !!input?.isPrivate,
  }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, setRoomStatePrivacy, upsertMember, isRoomMember, getRoomIsPrivate } =
      await import("@/integrations/db.server");
    const pool = await getPool();

    /* Quem já é privada só muda por quem está dentro.
       Repare o `else` mais abaixo: reabrir a sala APAGA a lista de membros
       inteira. Sem esta trava, qualquer pessoa esvaziava a lista de uma sala
       privada alheia — e na chamada seguinte entrava, porque sala sem membros
       admite o primeiro que chega. Sala aberta continua livre para fechar:
       quem fecha é o primeiro a entrar, e vira membro no mesmo ato. */
    const jaEraPrivada =
      isDiretoriaRoom(data.roomName) || !!(await getRoomIsPrivate(pool, data.roomName));
    if (jaEraPrivada && !(await isRoomMember(pool, data.roomName, eu))) {
      throw new Error("Só quem participa da sala pode mudar a privacidade dela.");
    }

    const isPrivate = isDiretoriaRoom(data.roomName) || data.isPrivate;
    await setRoomStatePrivacy(pool, data.roomName, isPrivate, eu);
    if (isPrivate) {
      // Mantém quem já está conectado como membro (não expulsa ninguém).
      const apiKey = process.env.LIVEKIT_API_KEY;
      const apiSecret = process.env.LIVEKIT_API_SECRET;
      const wsUrl = process.env.LIVEKIT_URL;
      const memberIds = new Set<number>([eu]);
      if (apiKey && apiSecret && wsUrl) {
        try {
          const httpUrl = wsUrl.replace(/^wss:\/\//, "https://").replace(/^ws:\/\//, "http://");
          const { RoomServiceClient } = await import("livekit-server-sdk");
          const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);
          const parts = await svc.listParticipants(data.roomName);
          for (const p of parts) {
            // A identidade do LiveKit é "<id>-<sufixo>"; o pedaço da frente é
            // a pessoa. Agora precisa ser número, então quem não converter
            // (um convidado por link, por exemplo) simplesmente não entra na
            // lista de membros — que é o comportamento certo.
            const n = Number((p.identity || "").split("-")[0]);
            if (Number.isInteger(n) && n > 0) memberIds.add(n);
          }
        } catch {
          /* ignore */
        }
      }
      for (const uid of memberIds) {
        await upsertMember(pool, data.roomName, uid, eu);
      }
    } else {
      // Sala reaberta: limpa pedidos e lista de membros.
      const { sql } = await import("@/integrations/db.server");
      await pool
        .request()
        .input("room", sql.NVarChar, data.roomName)
        .query(`DELETE FROM gestor.sala_pedidos_de_entrada WHERE sala=@room`);
      await pool
        .request()
        .input("room", sql.NVarChar, data.roomName)
        .query(`DELETE FROM gestor.sala_participantes WHERE sala=@room`);
    }
    return { ok: true, pin: null };
  });

export const inviteToRoom = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; targetUserId: string }) => ({
    roomName: sanitizeRoomName(input?.roomName),
    targetUserId: pessoaAlvo(input?.targetUserId),
  }))
  .handler(async ({ data }) => {
    /* Esta era a porta principal, e ela anulava todo o resto.
       A linha antiga inscrevia o PRÓPRIO convidador como membro, sem checar
       nada, com o id que ele mesmo mandava:

           upsertMember(pool, roomName, inviterUserId, inviterUserId)

       Ou seja: qualquer pessoa se colocava na sala privada da diretoria e, na
       chamada seguinte, o `getLiveKitToken` a deixava entrar — legitimamente,
       porque a essa altura ela era membro de verdade. Fechar só o token não
       resolveria nada enquanto isto existisse. */
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, upsertMember, isRoomMember, getRoomIsPrivate } =
      await import("@/integrations/db.server");
    const pool = await getPool();

    // Convite é um direito de quem está dentro. Em sala aberta a lista de
    // membros não decide entrada, então não há o que proteger.
    const privada =
      isDiretoriaRoom(data.roomName) || !!(await getRoomIsPrivate(pool, data.roomName));
    if (privada && !(await isRoomMember(pool, data.roomName, eu))) {
      throw new Error("Só quem participa da sala pode convidar alguém.");
    }

    await upsertMember(pool, data.roomName, eu, eu);
    await upsertMember(pool, data.roomName, data.targetUserId, eu);
    return { ok: true };
  });

export const knockRoom = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; userName: string }) => ({
    roomName: sanitizeRoomName(input?.roomName),
    // `userId` saiu: dava para bater na porta em nome de outra pessoa, e o
    // nome que aparece para quem aprova vinha do mesmo lugar.
    userName:
      typeof input?.userName === "string" && input.userName.trim()
        ? input.userName.trim().slice(0, 80)
        : "",
  }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, sql, isRoomMember } = await import("@/integrations/db.server");
    const pool = await getPool();
    if (await isRoomMember(pool, data.roomName, eu)) {
      return { status: "approved" as const, knockId: null };
    }
    // Reaproveita pedido pendente/aprovado se existir.
    const existing = await pool
      .request()
      .input("room", sql.NVarChar, data.roomName)
      .input("uid", sql.Int, eu)
      .query(
        `SELECT TOP 1 id, situacao AS status FROM gestor.sala_pedidos_de_entrada
          WHERE sala=@room AND pessoa_id=@uid AND situacao IN ('esperando','aceito')
          ORDER BY em DESC`,
      );
    const ex = existing.recordset[0] as { id: string; status: "pending" | "approved" } | undefined;
    // O banco guarda "esperando"/"aceito"; a tela espera pending/approved.
    if (ex) return { status: PEDIDO_NO_APP[ex.status] ?? "pending", knockId: ex.id };

    const inserted = await pool
      .request()
      .input("room", sql.NVarChar, data.roomName)
      .input("uid", sql.Int, eu)
      .input("name", sql.NVarChar, data.userName || String(eu))
      .query(
        `INSERT INTO gestor.sala_pedidos_de_entrada (sala, pessoa_id, pessoa_nome)
         OUTPUT INSERTED.id VALUES (@room, @uid, @name)`,
      );
    return { status: "pending" as const, knockId: inserted.recordset[0].id as string };
  });

export const getKnockStatus = createServerFn({ method: "POST" })
  .validator((input: { knockId: string }) => {
    const id = typeof input?.knockId === "string" ? input.knockId.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Pedido inválido");
    return { knockId: id };
  })
  .handler(async ({ data }) => {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("id", sql.UniqueIdentifier, data.knockId)
      .query(`SELECT situacao AS status FROM gestor.sala_pedidos_de_entrada WHERE id=@id`);
    /* Traduz para o que a tela compara. Devolvia "aceito" cru, e a tela
       esperava "approved": quem batia na porta ficava esperando para sempre,
       mesmo depois de aceito (auditoria de 08/10/2026). */
    const bruto = r.recordset[0]?.status as string | undefined;
    const status: "pending" | "approved" | "denied" | "unknown" =
      (bruto && PEDIDO_NO_APP[bruto]) || "unknown";
    return { status };
  });

export const listRoomKnocks = createServerFn({ method: "POST" })
  .validator((input: { roomName: string }) => ({
    roomName: sanitizeRoomName(input?.roomName),
  }))
  .handler(async ({ data }) => {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("room", sql.NVarChar, data.roomName)
      .query(
        `SELECT id,
                pessoa_id   AS requester_user_id,
                pessoa_nome AS requester_name,
                situacao    AS status,
                em          AS created_at
           FROM gestor.sala_pedidos_de_entrada
          WHERE sala=@room AND situacao='esperando'
          ORDER BY em ASC`,
      );
    return {
      knocks: (r.recordset ?? []).map(
        (k: {
          id: string;
          requester_user_id: number;
          requester_name: string;
          status: string;
          created_at: Date;
        }) => ({
          ...k,
          // A interface compara ids como texto (User.id é string no app).
          requester_user_id: String(k.requester_user_id),
          status: PEDIDO_NO_APP[k.status] ?? k.status,
          created_at: iso(k.created_at) as string,
        }),
      ),
    };
  });

export const resolveKnock = createServerFn({ method: "POST" })
  .validator((input: { knockId: string; approve: boolean }) => {
    const id = typeof input?.knockId === "string" ? input.knockId.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Pedido inválido");
    // `resolverUserId` saiu: era quem assinava a aprovação.
    return { knockId: id, approve: !!input?.approve };
  })
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, sql, upsertMember, isRoomMember } = await import("@/integrations/db.server");
    const pool = await getPool();
    const kr = await pool
      .request()
      .input("id", sql.UniqueIdentifier, data.knockId)
      .query(
        `SELECT id, sala AS room_name, pessoa_id AS requester_user_id, situacao AS status
           FROM gestor.sala_pedidos_de_entrada WHERE id=@id`,
      );
    const knock = kr.recordset[0] as
      { id: string; room_name: string; requester_user_id: number; status: string } | undefined;
    if (!knock || knock.status !== "esperando") return { ok: false };

    /* Aprovar um pedido é o outro caminho para virar membro — e antes não havia
       checagem nenhuma de quem aprovava. Quem batesse na porta podia aprovar o
       próprio pedido: bastava mandar o `knockId` que acabou de receber. */
    if (!(await isRoomMember(pool, knock.room_name, eu))) {
      throw new Error("Só quem participa da sala pode responder a um pedido.");
    }

    await pool
      .request()
      .input("id", sql.UniqueIdentifier, knock.id)
      .input(
        "situacao",
        sql.NVarChar,
        data.approve ? PEDIDO_NO_BANCO.approved : PEDIDO_NO_BANCO.denied,
      )
      .input("por", sql.Int, eu)
      .query(
        `UPDATE gestor.sala_pedidos_de_entrada
           SET situacao=@situacao, respondido_por=@por, respondido_em=SYSDATETIMEOFFSET()
         WHERE id=@id`,
      );
    if (data.approve) {
      await upsertMember(pool, knock.room_name, knock.requester_user_id, eu);
    }
    return { ok: true };
  });

// Publica quem está falando para aparecer no card da sala.
export const updateActiveSpeakers = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; speakers: string[] }) => {
    const roomName = sanitizeRoomName(input?.roomName);
    const speakers = Array.isArray(input?.speakers)
      ? input.speakers
          .filter((s): s is string => typeof s === "string")
          .map((s) => s.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 20)
      : [];
    return { roomName, speakers };
  })
  .handler(async ({ data }) => {
    // Só quem está logado: sem isto, qualquer um de fora escrevia no cartão das salas.
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    await pessoaDaSessao();
    // Na memória, não no banco — ver `locutores-das-salas.server`.
    const { publicarLocutores } = await import("@/lib/locutores-das-salas.server");
    publicarLocutores(data.roomName, data.speakers);
    return { ok: true };
  });

// =============== External guest invites ===============
// Tokens curtos assinados com LIVEKIT_API_SECRET — sem linha no banco.

function base64UrlEncode(buf: ArrayBuffer | Uint8Array) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const s = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function signGuestToken(payload: { r: string; e: number }, secret: string) {
  const enc = new TextEncoder();
  const body = base64UrlEncode(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body) as BufferSource);
  return `${body}.${base64UrlEncode(sig)}`;
}

async function verifyGuestToken(
  token: string,
  secret: string,
): Promise<{ r: string; e: number } | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    base64UrlDecode(sig) as BufferSource,
    enc.encode(body) as BufferSource,
  );
  if (!ok) return null;
  try {
    const dec = new TextDecoder().decode(base64UrlDecode(body));
    const parsed = JSON.parse(dec) as { r: string; e: number };
    if (typeof parsed?.r !== "string" || typeof parsed?.e !== "number") return null;
    if (parsed.e < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const createGuestInvite = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; hours?: number }) => ({
    roomName: sanitizeRoomName(input?.roomName),
    hours: Math.max(1, Math.min(72, Math.floor(input?.hours ?? 24))),
  }))
  .handler(async ({ data }) => {
    const secret = process.env.LIVEKIT_API_SECRET;
    if (!secret) throw new Error("LiveKit não configurado no servidor");

    /* Este é o mais perigoso dos convites: ele devolve um token que dá entrada
       a QUALQUER pessoa com o link, sem login, por até 72 horas. E a linha de
       baixo inscrevia o convidador como membro — o mesmo furo do inviteToRoom,
       mas com um link compartilhável no fim. */
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();

    const { getPool, upsertMember, isRoomMember, getRoomIsPrivate } =
      await import("@/integrations/db.server");
    const pool = await getPool();

    const privada =
      isDiretoriaRoom(data.roomName) || !!(await getRoomIsPrivate(pool, data.roomName));
    if (privada && !(await isRoomMember(pool, data.roomName, eu))) {
      throw new Error("Só quem participa da sala pode gerar convite de visitante.");
    }

    await upsertMember(pool, data.roomName, eu, eu);
    const exp = Math.floor(Date.now() / 1000) + data.hours * 3600;
    const token = await signGuestToken({ r: data.roomName, e: exp }, secret);
    return { token, expiresAt: exp };
  });

export const getGuestLiveKitToken = createServerFn({ method: "POST" })
  .validator((input: { roomName: string; guestToken: string; name: string }) => {
    const roomName = sanitizeRoomName(input?.roomName);
    const guestToken =
      typeof input?.guestToken === "string" ? input.guestToken.trim().slice(0, 512) : "";
    if (!guestToken || !/^[A-Za-z0-9_\-.]+$/.test(guestToken)) {
      throw new Error("Convite inválido");
    }
    const name = (typeof input?.name === "string" ? input.name : "").trim().slice(0, 60);
    if (name.length < 2) throw new Error("Digite seu nome");
    return { roomName, guestToken, name };
  })
  .handler(async ({ data }) => {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const url = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !url) throw new Error("LiveKit não configurado no servidor");
    const verified = await verifyGuestToken(data.guestToken, apiSecret);
    if (!verified || verified.r !== data.roomName) {
      throw new Error("Convite expirado ou inválido");
    }
    const { AccessToken } = await import("livekit-server-sdk");
    const identity = `guest-${Math.random().toString(36).slice(2, 10)}`;
    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name: `${data.name} (convidado)`,
      ttl: 60 * 60 * 4,
    });
    at.addGrant({
      room: data.roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();
    return { token, url, identity };
  });
