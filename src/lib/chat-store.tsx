import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { useFluxo } from "@/lib/fluxo-store";
import {
  chatMarkRead,
  chatSend,
  chatThreads,
  definirEstado,
  definirStatusPersonalizado,
  presenceHeartbeat,
  presenceList,
} from "@/lib/chat.functions";
import {
  acrescentarAntigas,
  comEdicoes,
  comMinhaReacao,
  edicoesPendentes,
  ehGrupo,
  idDoGrupo,
  juntarJanela,
  textoDoEvento,
  type AnexoNoChat,
  type CitadaNoChat,
  type EventoDoGrupo,
  type GrupoNaLista,
  type LeituraNoGrupo,
  type MensagemDoChat,
} from "@/lib/conversa-do-chat";
import { primeiroNome } from "@/integrations/iam/types";
import { paraEstado, type EstadoDoChat, type SituacaoNoChat } from "@/lib/estado-do-chat";
import { statusVigente, type StatusPersonalizado } from "@/lib/status-personalizado";
import { tocarMensagemNova } from "@/lib/sons";
import { desktopFlashTaskbar, desktopTempoOcioso, isTauri } from "@/lib/desktop";
import { avisarNoSistema } from "@/lib/aviso-do-sistema";
import { nomeCurto } from "@/lib/nome-curto";

/** Parado por este tempo, quem está Disponível vira Ausente sozinho. */
const AUSENTE_APOS_S = 5 * 60;
/** Mexeu há menos que isto: a pessoa voltou. */
const VOLTOU_SE_ATIVO_HA_S = 60;
/** Marca de que o Ausente atual foi o automático — só esse volta sozinho. */
const CHAVE_AUSENTE_AUTOMATICO = "fluxo.chat.ausente-automatico";

export interface ChatThread {
  /** A pessoa (id) ou o grupo (`g:<id>`, 08/12/2026) — ver `ehGrupo`. */
  peer: string;
  body: string | null;
  att_type: string | null;
  created_at: string;
  from_user_id: string;
  unread: number;
  /** Só no grupo: a última linha é um evento ("Ana adicionou Bruno"). */
  evento?: EventoDoGrupo | null;
  grupo?: GrupoNaLista;
}

/** Um arquivo escolhido no campo, antes de subir. `dataUrl` é `data:` ou `blob:`. */
export type AnexoPendente = { name: string; type: string; dataUrl: string };

/**
 * A pessoa está olhando para o app agora?
 *
 * É a pergunta por trás de três coisas: marcar mensagem como lida, calar o som
 * de mensagem nova e — por consequência — o "visualizado" que a outra pessoa
 * vê. As três precisam da mesma resposta, senão uma desmente a outra.
 *
 * `document.hidden` sozinho não basta. No teste de 11/09, com a conversa aberta
 * e o app de desktop minimizado, o som de mensagem nova não tocou — e a única
 * forma de o código chegar lá é o documento continuar se declarando visível
 * com a janela minimizada. Ou seja, o WebView não avisa o minimizar. Com o
 * visto, o mesmo buraco faria a outra pessoa ver ✓✓ numa mensagem que ninguém
 * leu.
 *
 * `hasFocus()` fecha isso: janela minimizada, ou outro programa na frente, não
 * tem o foco. O custo é que conversa aberta num segundo monitor, com o foco em
 * outro programa, também não conta como lida até a pessoa voltar ao app — que
 * é o lado certo de errar, porque um "visualizado" falso é uma mentira na tela
 * de outra pessoa e um atrasado não é.
 */
export function pessoaOlhando(): boolean {
  return typeof document !== "undefined" && !document.hidden && document.hasFocus();
}

interface ChatCtx {
  presence: Record<string, number>; // userId -> last_seen ms
  isOnline: (userId: string) => boolean;
  /** Offline, ou o status que a pessoa escolheu — é o que a bolinha mostra. */
  situacaoDe: (userId: string) => SituacaoNoChat;
  /** O meu status escolhido. */
  meuEstado: EstadoDoChat;
  mudarMeuEstado: (estado: EstadoDoChat) => void;
  /**
   * O status personalizado (emoji + texto, 19/10/2026) de alguém, já sem o
   * vencido. Vale também para quem está offline — "🚜 Em campo" é o recado de
   * quem não está no computador.
   */
  statusDe: (userId: string) => StatusPersonalizado | null;
  meuStatus: StatusPersonalizado | null;
  /** `null` limpa. Devolve a promessa para a tela avisar se não gravou. */
  mudarMeuStatus: (status: StatusPersonalizado | null) => Promise<void>;
  threads: ChatThread[];
  /**
   * Não lidas fora das conversas que estão desenhadas na tela agora — o
   * número de TODO badge de chat. Substituiu o `totalUnread`, que contava
   * também a conversa aberta e fazia o badge piscar por ela.
   */
  naoLidasFora: number;
  /**
   * Anuncia que a conversa com `peerId` está desenhada na tela; devolve a
   * função que desfaz o anúncio. Quem chama é a lista de mensagens, ao montar.
   */
  registrarNaTela: (peerId: string) => () => void;
  openWindows: string[];
  minimized: string[];
  openChat: (userId: string) => void;
  closeChat: (userId: string) => void;
  minimizeChat: (userId: string) => void;
  sendMessage: (
    /** A pessoa ou o grupo (`g:<id>`). */
    toUserId: string,
    body: string,
    /** Os arquivos da mensagem — até `MAX_ANEXOS_POR_MENSAGEM` (08/12/2026). */
    anexos?: readonly AnexoPendente[],
    /** A mensagem que esta responde, se for uma resposta (30/11/2026). */
    resposta?: MensagemDaConversa,
  ) => Promise<void>;
  /**
   * A mensagem MINHA que cada conversa está editando agora (08/12/2026) — a
   * faixa "Editando mensagem" em cima do campo. Mesmo molde de `respondendoA`:
   * quem começa é o lápis do balão, na lista; quem termina é o campo.
   */
  editandoA: Record<string, MensagemDaConversa | undefined>;
  editarA: (peerId: string, mensagem: MensagemDaConversa | null) => void;
  /** Grava o texto novo. Aparece na hora; se a ida falhar, volta e a promessa rejeita. */
  editarMensagem: (peerId: string, mensagemId: string, corpo: string) => Promise<void>;
  /** As minhas edições a caminho do servidor (mensagem → texto novo). */
  edicoes: Readonly<Record<string, string>>;
  /** Tira da lista de edições as que a conversa já trouxe do servidor. */
  confirmarEdicoes: (conversa: readonly MensagemDaConversa[]) => void;
  /** O grupo de uma conversa `g:<id>`, como veio na lista de conversas. */
  grupoDe: (peerId: string) => GrupoNaLista | undefined;
  /** Relê a lista de conversas já (um grupo foi criado, editado, deixado). */
  recarregarConversas: () => void;
  /**
   * Os grupos em que não estou mais (saí, fui tirado ou ele foi apagado), pelo
   * que a conversa aberta respondeu. É o que troca o campo de escrever pelo aviso.
   */
  removidos: Readonly<Record<string, "saiu" | "apagado">>;
  marcarRemovido: (peerId: string, motivo: "saiu" | "apagado" | null) => void;
  /**
   * A mensagem que cada conversa está respondendo agora — a faixa "Respondendo a
   * Fulano" em cima do campo. Mora aqui, e não no campo, porque quem começa a
   * resposta é o balão, na lista: são dois componentes que não se conhecem.
   */
  respondendoA: Record<string, MensagemDaConversa | undefined>;
  responderA: (peerId: string, mensagem: MensagemDaConversa | null) => void;
  markRead: (peerId: string) => void;
  /** Incrementa a cada mensagem enviada/recebida — usado para forçar refetch. */
  pulse: number;
  /** Minhas mensagens a caminho do servidor, para aparecerem na conversa na hora. */
  enviando: EnvioPendente[];
  /** Tira da lista de pendentes as que a conversa já trouxe do servidor. */
  descartarEnvios: (idsNoServidor: ReadonlySet<string>) => void;
}

/**
 * Mensagem que eu mandei e o servidor ainda não devolveu na conversa.
 *
 * Existe porque a conversa só se atualiza depois da ida e volta ao servidor
 * (Railway nos EUA, banco no Azure): a mensagem sumia do campo e demorava a
 * aparecer na lista, e parecia que o Enter não tinha ido.
 */
export type EnvioPendente = {
  idLocal: string;
  /** O id que o servidor deu, quando já respondeu. */
  idNoServidor: string | null;
  /** Anexo já enviado (ou não havia). Antes disso a versão do servidor chega sem ele. */
  concluido: boolean;
  peer: string;
  mensagem: MensagemDaConversa;
};

const Ctx = createContext<ChatCtx | null>(null);
const ONLINE_WINDOW_MS = 45_000;

export function ChatProvider({ children }: { children: ReactNode }) {
  const { currentUser, isAuthenticated, users } = useFluxo();
  /* Nomes para a notificação do Windows. Em ref pelo mesmo motivo dos outros
     abaixo: nas dependências do laço, reiniciariam o intervalo calibrado. */
  const pessoasRef = useRef(users);
  pessoasRef.current = users;
  const [presence, setPresence] = useState<Record<string, number>>({});
  const [estados, setEstados] = useState<Record<string, EstadoDoChat>>({});
  const [meuEstado, setMeuEstado] = useState<EstadoDoChat>("disponivel");
  /* O laço das mensagens lê o status por aqui para decidir o som, pelo mesmo
     motivo de `contagemNaTelaRef`: nas dependências, trocar de status
     reiniciaria o intervalo calibrado. */
  const meuEstadoRef = useRef<EstadoDoChat>("disponivel");
  /* Troca feita agora e ainda não confirmada pela lista de presença. Sem isto,
     uma sondagem que saiu antes da troca voltaria com o status antigo e o
     seletor pularia de volta por um instante. */
  const trocaPendenteRef = useRef<{ estado: EstadoDoChat; ate: number } | null>(null);
  /* O status personalizado de cada um, vindo da mesma sondagem da presença. O
     meu tem a mesma proteção da troca de estado logo acima: uma sondagem que
     saiu antes da troca não pode desfazê-la na tela. */
  const [statusPorPessoa, setStatusPorPessoa] = useState<
    Record<string, StatusPersonalizado | null>
  >({});
  const [meuStatus, setMeuStatus] = useState<StatusPersonalizado | null>(null);
  const statusPendenteRef = useRef<{ status: StatusPersonalizado | null; ate: number } | null>(
    null,
  );
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [openWindows, setOpenWindows] = useState<string[]>([]);
  const [minimized, setMinimized] = useState<string[]>([]);
  const [pulse, setPulse] = useState(0);
  const [enviando, setEnviando] = useState<EnvioPendente[]>([]);
  const [respondendoA, setRespondendoA] = useState<Record<string, MensagemDaConversa | undefined>>(
    {},
  );
  const [editandoA, setEditandoA] = useState<Record<string, MensagemDaConversa | undefined>>({});
  const [edicoes, setEdicoes] = useState<Readonly<Record<string, string>>>({});
  const [removidos, setRemovidos] = useState<Readonly<Record<string, "saiu" | "apagado">>>({});
  const meId = currentUser?.id;

  /* `null` = ainda não sabemos quantas eram; a primeira consulta semeia.
     Fica num ref, e não em estado, porque ninguém desenha este número — ele
     serve só para comparar com o próximo e decidir se toca o som. Em estado,
     causaria um render a cada 3 segundos sem nada mudar na tela. */
  const totalNaoLidasRef = useRef<number | null>(null);
  /* A mesma base, por conversa: o total diz que chegou mensagem, este diz de
     QUEM — que é o que a notificação do Windows precisa mostrar. */
  const naoLidasPorPessoaRef = useRef<Map<string, number> | null>(null);

  /* Conversas desenhadas na tela agora, com contagem.
     Vale para as duas portas do chat — a janela do dock e a página /chat. Antes
     só as janelas do dock contavam (vinham de `openWindows`), então na página
     /chat a mensagem de quem você estava lendo tocava o som e acendia o número
     como se estivesse em outro lugar.

     Contagem e não conjunto porque a mesma conversa pode estar nas duas portas
     ao mesmo tempo; fechar uma não pode tirar a outra da tela.

     O mapa vive num ref porque quem o lê é o laço de sondagem, e ele não pode
     entrar nas dependências do laço: reiniciaria o intervalo de 3s a cada
     conversa aberta, e esse relógio está calibrado. O estado ao lado é só para
     o número do badge redesenhar. */
  const contagemNaTelaRef = useRef<Map<string, number>>(new Map());
  const [naTela, setNaTela] = useState<ReadonlySet<string>>(() => new Set());

  const registrarNaTela = useCallback((peerId: string) => {
    const m = contagemNaTelaRef.current;
    m.set(peerId, (m.get(peerId) ?? 0) + 1);
    setNaTela(new Set(m.keys()));
    return () => {
      const n = (m.get(peerId) ?? 1) - 1;
      if (n <= 0) m.delete(peerId);
      else m.set(peerId, n);
      setNaTela(new Set(m.keys()));
    };
  }, []);

  // Heartbeat de presença
  useEffect(() => {
    if (!isAuthenticated || !meId) return;
    let cancelled = false;
    const beat = () => {
      void presenceHeartbeat().catch(() => {});
    };
    beat();
    const id = window.setInterval(() => !cancelled && beat(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [meId, isAuthenticated]);

  // Lista de presença
  useEffect(() => {
    if (!isAuthenticated || !meId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await presenceList();
        if (cancelled) return;
        const map: Record<string, number> = {};
        const est: Record<string, EstadoDoChat> = {};
        const sts: Record<string, StatusPersonalizado | null> = {};
        for (const p of res.presence ?? []) {
          map[p.user_id] = new Date(p.last_seen).getTime();
          est[p.user_id] = paraEstado(p.estado);
          if (p.status) sts[p.user_id] = p.status;
        }
        const stPendente = statusPendenteRef.current;
        if (stPendente && Date.now() < stPendente.ate) {
          sts[meId] = stPendente.status;
        } else {
          statusPendenteRef.current = null;
          setMeuStatus(sts[meId] ?? null);
        }
        setStatusPorPessoa(sts);
        setPresence(map);
        // O meu vem do banco também: quem deixou "ocupado" ontem continua
        // ocupado ao abrir o app hoje, em qualquer computador.
        const pendente = trocaPendenteRef.current;
        if (pendente && Date.now() < pendente.ate) {
          est[meId] = pendente.estado;
        } else {
          trocaPendenteRef.current = null;
          if (est[meId]) {
            meuEstadoRef.current = est[meId];
            setMeuEstado(est[meId]);
          }
        }
        setEstados(est);
      } catch {
        /* ignore */
      }
    };
    void poll();
    const id = window.setInterval(poll, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [meId, isAuthenticated]);

  // Threads (lista de conversas + não lidas)
  useEffect(() => {
    if (!isAuthenticated || !meId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await chatThreads();
        if (cancelled) return;
        const lista = res.threads ?? [];
        setThreads(lista);

        /* Som só quando o total de não lidas SOBE.
           Comparar com o total anterior é o que separa "chegou mensagem" de
           "as mesmas mensagens continuam lá" — a cada 3 segundos esta consulta
           devolve o mesmo número, e tocar por número maior que zero faria um
           alarme a cada três segundos até a pessoa abrir a conversa.

           O primeiro resultado só semeia a base e não toca nada: senão entrar
           no app com mensagens antigas por ler dispararia o som no login, por
           algo que já estava lá ontem. */
        /* Conversa na tela E pessoa olhando não entra na conta.
           Sem isto, a mensagem que a pessoa está VENDO chegar tocava o som e
           piscava a barra, avisando de algo que já estava sendo lido. A metade
           "pessoa olhando" é a que importa: app minimizado ou em segundo plano
           faz a conversa estar aberta não significar nada, e o aviso volta a
           fazer sentido. Ver `pessoaOlhando` — era aqui que o app minimizado
           ficava mudo.

           A leitura vem de um ref, e não das dependências deste efeito: ver a
           nota em `contagemNaTelaRef`. */
        const aVista = pessoaOlhando() ? contagemNaTelaRef.current : new Map<string, number>();
        const total = lista.reduce((s, t) => s + (aVista.has(t.peer) ? 0 : t.unread || 0), 0);
        const anterior = totalNaoLidasRef.current;
        totalNaoLidasRef.current = total;
        if (anterior !== null && total > anterior) {
          // Ocupado cala só o som. O número e a barra piscando continuam: a
          // pessoa escolheu não ser interrompida, não deixar de saber.
          if (meuEstadoRef.current !== "ocupado") tocarMensagemNova();
          // Só o botão da barra, não a janela: ver a nota em `desktopFlashTaskbar`.
          void desktopFlashTaskbar("informativo");
        }

        /* Notificação do Windows, por conversa que ganhou mensagem — só com o
           app fora de foco (ver `avisarNoSistema`). Ocupado cala, como o som:
           uma notificação na tela interrompe tanto quanto ele. A `tag` por
           pessoa faz a segunda mensagem substituir a primeira, em vez de
           empilhar uma notificação por mensagem. */
        const porPessoaAntes = naoLidasPorPessoaRef.current;
        naoLidasPorPessoaRef.current = new Map(lista.map((t) => [t.peer, t.unread || 0]));
        if (porPessoaAntes && meuEstadoRef.current !== "ocupado") {
          const comNovas = lista.filter((t) => (t.unread || 0) > (porPessoaAntes.get(t.peer) ?? 0));
          for (const t of comNovas.slice(0, 3)) {
            if (t.grupo) {
              /* Grupo (08/12/2026): o título é o grupo; o corpo diz quem falou —
                 ou a linha do evento, que é como quem foi adicionado fica sabendo. */
              const primeiro = (id: string) =>
                primeiroNome(pessoasRef.current.find((u) => u.id === id)?.name ?? "Alguém");
              const autor = t.from_user_id === meId ? "Você" : primeiro(t.from_user_id);
              const texto = t.evento
                ? textoDoEvento(t.evento, t.body, autor, (id) =>
                    id === meId ? "você" : primeiro(id),
                  )
                : `${autor}: ${t.body || (t.att_type ? "📎 Anexo" : "")}`;
              void avisarNoSistema({ titulo: t.grupo.nome, corpo: texto, tag: `chat-${t.peer}` });
              continue;
            }
            const nome = pessoasRef.current.find((u) => u.id === t.peer)?.name;
            void avisarNoSistema({
              titulo: nome ? `Mensagem de ${nomeCurto(nome)}` : "Nova mensagem",
              corpo: t.body || (t.att_type ? "📎 Anexo" : ""),
              tag: `chat-${t.peer}`,
            });
          }
        }
      } catch {
        /* ignore */
      }
    };
    void poll();
    const id = window.setInterval(poll, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [meId, isAuthenticated, pulse]);

  const isOnline = useCallback(
    (userId: string) => Date.now() - (presence[userId] ?? 0) < ONLINE_WINDOW_MS,
    [presence],
  );

  const situacaoDe = useCallback(
    (userId: string): SituacaoNoChat => {
      // O meu é o escolhido agora, sem esperar a próxima sondagem.
      if (userId === meId) return meuEstado;
      return isOnline(userId) ? (estados[userId] ?? "disponivel") : "offline";
    },
    [isOnline, estados, meId, meuEstado],
  );

  const statusDe = useCallback(
    (userId: string): StatusPersonalizado | null =>
      // Confere o vencimento na hora de desenhar: a resposta da sondagem fica
      // 10 s na tela, e "volto às 14h" não pode sobrar às 14h05.
      statusVigente(userId === meId ? meuStatus : statusPorPessoa[userId]),
    [statusPorPessoa, meId, meuStatus],
  );

  const mudarMeuStatus = useCallback(async (status: StatusPersonalizado | null) => {
    const anterior = statusPendenteRef.current;
    setMeuStatus(status);
    statusPendenteRef.current = { status, ate: Date.now() + 15_000 };
    try {
      await definirStatusPersonalizado({ data: { status } });
    } catch (e) {
      // Não gravou: a próxima sondagem traz de volta o que está no banco.
      statusPendenteRef.current = anterior && Date.now() < anterior.ate ? anterior : null;
      throw e;
    }
  }, []);

  /* Quem pôs o Ausente: a pessoa ou o relógio. Guardado no localStorage porque
     o app pode ser fechado e reaberto no meio — o status vem do banco como
     "ausente", e sem a marca ninguém saberia que ele deve voltar sozinho. */
  const ausenteAutomaticoRef = useRef(false);
  useEffect(() => {
    try {
      ausenteAutomaticoRef.current = localStorage.getItem(CHAVE_AUSENTE_AUTOMATICO) === "1";
    } catch {
      /* sem localStorage, a marca vale só nesta sessão */
    }
  }, []);
  const marcarAutomatico = (v: boolean) => {
    ausenteAutomaticoRef.current = v;
    try {
      if (v) localStorage.setItem(CHAVE_AUSENTE_AUTOMATICO, "1");
      else localStorage.removeItem(CHAVE_AUSENTE_AUTOMATICO);
    } catch {
      /* idem */
    }
  };

  const gravarEstado = useCallback((estado: EstadoDoChat) => {
    meuEstadoRef.current = estado;
    setMeuEstado(estado);
    trocaPendenteRef.current = { estado, ate: Date.now() + 15_000 };
    void definirEstado({ data: { estado } }).catch(() => {
      trocaPendenteRef.current = null;
    });
  }, []);

  // Escolha da pessoa: vale mais que o automático, então apaga a marca.
  const mudarMeuEstado = useCallback(
    (estado: EstadoDoChat) => {
      marcarAutomatico(false);
      gravarEstado(estado);
    },
    [gravarEstado],
  );

  /* Ausente automático — só no app de desktop, que mede o computador inteiro.
     No navegador não liga: lá só daria para ver o mouse dentro da página, e
     quem trabalha em outro programa seria dado como ausente estando ali.

     Regras: só sai de Disponível (Ocupado e o Ausente escolhido à mão ficam
     como estão) e só volta sozinho o Ausente que ele mesmo pôs. Consulta a cada
     30s — a volta leva até isso para aparecer, o que basta para um status. */
  useEffect(() => {
    if (!isAuthenticated || !meId || !isTauri()) return;
    let cancelado = false;
    const conferir = async () => {
      const parado = await desktopTempoOcioso();
      if (cancelado || parado === null) return;
      const atual = meuEstadoRef.current;
      if (ausenteAutomaticoRef.current && atual !== "ausente") {
        // Trocado em outro computador: a marca não vale mais.
        marcarAutomatico(false);
      }
      if (atual === "disponivel" && parado >= AUSENTE_APOS_S) {
        marcarAutomatico(true);
        gravarEstado("ausente");
      } else if (
        atual === "ausente" &&
        ausenteAutomaticoRef.current &&
        parado < VOLTOU_SE_ATIVO_HA_S
      ) {
        marcarAutomatico(false);
        gravarEstado("disponivel");
      }
    };
    void conferir();
    const id = window.setInterval(conferir, 30_000);
    return () => {
      cancelado = true;
      window.clearInterval(id);
    };
  }, [meId, isAuthenticated, gravarEstado]);

  const openChat = useCallback((userId: string) => {
    setMinimized((m) => m.filter((u) => u !== userId)); // restaura se estava minimizado
    setOpenWindows((w) => (w.includes(userId) ? w : [...w.slice(-2), userId]));
  }, []);
  const closeChat = useCallback((userId: string) => {
    setOpenWindows((w) => w.filter((u) => u !== userId));
    setMinimized((m) => m.filter((u) => u !== userId));
    // Janela fechada: a resposta (ou a edição) que estava sendo escrita não fica esperando.
    setRespondendoA((r) => semChave(r, userId));
    setEditandoA((r) => semChave(r, userId));
  }, []);
  // Responder e editar não andam juntos: começar um desfaz o outro.
  const responderA = useCallback((peerId: string, mensagem: MensagemDaConversa | null) => {
    setRespondendoA((r) => (mensagem ? { ...r, [peerId]: mensagem } : semChave(r, peerId)));
    if (mensagem) setEditandoA((r) => semChave(r, peerId));
  }, []);
  const editarA = useCallback((peerId: string, mensagem: MensagemDaConversa | null) => {
    setEditandoA((r) => (mensagem ? { ...r, [peerId]: mensagem } : semChave(r, peerId)));
    if (mensagem) setRespondendoA((r) => semChave(r, peerId));
  }, []);

  const editarMensagem = useCallback(async (peerId: string, mensagemId: string, corpo: string) => {
    // O texto novo aparece já; sai quando a conversa trouxer o mesmo do servidor.
    setEdicoes((e) => ({ ...e, [mensagemId]: corpo }));
    const soltar = () =>
      setEdicoes((e) => {
        if (!(mensagemId in e)) return e;
        const resto = { ...e };
        delete resto[mensagemId];
        return resto;
      });
    try {
      if (ehGrupo(peerId)) {
        const { editarMensagemDoGrupo } = await import("@/lib/chat-grupos.functions");
        await editarMensagemDoGrupo({ data: { mensagemId, corpo } });
      } else {
        const { editarMensagem: editar } = await import("@/lib/chat.functions");
        await editar({ data: { mensagemId, corpo } });
      }
      // Rede de segurança: a edição não fica por cima para sempre se a conversa não a confirmar.
      window.setTimeout(soltar, 15_000);
      setPulse((p) => p + 1);
    } catch (e) {
      soltar();
      throw e;
    }
  }, []);

  const confirmarEdicoes = useCallback((conversa: readonly MensagemDaConversa[]) => {
    setEdicoes((e) => edicoesPendentes(conversa, e));
  }, []);

  const grupoDe = useCallback(
    (peerId: string) => threads.find((t) => t.peer === peerId)?.grupo,
    [threads],
  );
  const recarregarConversas = useCallback(() => setPulse((p) => p + 1), []);
  const marcarRemovido = useCallback((peerId: string, motivo: "saiu" | "apagado" | null) => {
    setRemovidos((r) => {
      if ((r[peerId] ?? null) === motivo) return r;
      if (motivo) return { ...r, [peerId]: motivo };
      const resto = { ...r };
      delete resto[peerId];
      return resto;
    });
  }, []);
  const minimizeChat = useCallback((userId: string) => {
    setMinimized((m) => (m.includes(userId) ? m : [...m, userId]));
  }, []);

  const sendMessage = useCallback(
    async (
      toUserId: string,
      body: string,
      arquivos: readonly AnexoPendente[] = [],
      resposta?: MensagemDaConversa,
    ) => {
      if (!meId) return;
      const grupo = ehGrupo(toUserId);
      /* O balão a caminho já mostra os arquivos, com o próprio conteúdo local. */
      const anexosLocais: AnexoNoChat[] = arquivos.map((a, i) => ({
        id: `local-${i}`,
        name: a.name,
        type: a.type,
        url: a.dataUrl,
      }));
      const att = arquivos[0];

      // A citação já aparece no balão que está a caminho, com o trecho que se tem.
      const citada: CitadaNoChat | null = resposta
        ? {
            id: resposta.id,
            indisponivel: false,
            from_user_id: resposta.from_user_id,
            body: resposta.body,
            att_type: resposta.att_type,
            created_at: resposta.created_at,
          }
        : null;

      // Aparece na conversa já, antes de o servidor responder.
      const idLocal = `enviando-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      setEnviando((l) => [
        ...l,
        {
          idLocal,
          idNoServidor: null,
          concluido: false,
          peer: toUserId,
          mensagem: {
            id: idLocal,
            from_user_id: meId,
            to_user_id: toUserId,
            body: body || null,
            att_name: att?.name ?? null,
            att_type: att?.type ?? null,
            att_data: att?.dataUrl ?? null,
            anexos: anexosLocais,
            created_at: new Date().toISOString(),
            read_at: null,
            resposta_de: resposta?.id ?? null,
            citada,
            enviando: true,
          },
        },
      ]);
      const marcar = (patch: Partial<EnvioPendente>) =>
        setEnviando((l) => l.map((e) => (e.idLocal === idLocal ? { ...e, ...patch } : e)));

      try {
        /* Duas idas, nesta ordem, e a ordem é obrigatória.
           O anexo aponta para a mensagem — `gestor.anexos.dono_id` — então a
           mensagem precisa existir antes. Por isso `chatSend` devolve o id: é
           ele que o envio do arquivo usa como dono. No grupo (08/12/2026), o
           mesmo com `grupoEnviar` e o dono `msg_grupo`. */
        const comAnexo = arquivos.length > 0;
        let idNoServidor: string;
        if (grupo) {
          const { grupoEnviar } = await import("@/lib/chat-grupos.functions");
          const r = await grupoEnviar({
            data: { grupoId: idDoGrupo(toUserId), body, comAnexo, respostaDe: resposta?.id },
          });
          idNoServidor = r.message.id;
        } else {
          const r = await chatSend({
            data: { toUserId, body, comAnexo, respostaDe: resposta?.id },
          });
          idNoServidor = r.message.id;
        }
        marcar({ idNoServidor });

        /* Vários arquivos (08/12/2026): um depois do outro, todos com o mesmo
           dono — a mensagem. A mensagem só deixa de estar "a caminho" quando o
           último subiu; antes disso a versão do servidor chegaria sem eles. */
        const donoTipo = grupo ? "msg_grupo" : "mensagem";
        for (const a of arquivos) {
          if (a.dataUrl.startsWith("blob:")) {
            /* Recado de voz e gravação de tela (19/10/2026): o arquivo está na
               memória do navegador e sobe em pedaços — o vídeo passa dos 5 MB
               do envio de uma vez só. Ver `subirArquivoEmPedacos`. */
            const { subirArquivoEmPedacos } = await import("@/lib/anexo-upload");
            const arquivo = await (await fetch(a.dataUrl)).blob();
            await subirArquivoEmPedacos(donoTipo, idNoServidor, arquivo, a.name, a.type);
            // Já está no servidor: a cópia na memória (até 25 MB) pode sair.
            const local = a.dataUrl;
            window.setTimeout(() => URL.revokeObjectURL(local), 120_000);
          } else {
            const { enviarAnexo } = await import("@/lib/anexo.functions");
            await enviarAnexo({
              data: {
                donoTipo,
                donoId: idNoServidor,
                nome: a.name,
                tipoMime: a.type,
                // O seletor de arquivo entrega data URL; o servidor tira o
                // cabeçalho e guarda os bytes no Blob.
                conteudo: a.dataUrl,
              },
            });
          }
        }
        marcar({ concluido: true });
      } catch (e) {
        // Não foi: some da conversa, e quem chamou devolve o texto ao campo.
        setEnviando((l) => l.filter((x) => x.idLocal !== idLocal));
        throw e;
      }

      setPulse((p) => p + 1);
    },
    [meId],
  );

  const descartarEnvios = useCallback((idsNoServidor: ReadonlySet<string>) => {
    setEnviando((l) => {
      const resto = l.filter(
        (e) => !(e.concluido && e.idNoServidor && idsNoServidor.has(e.idNoServidor)),
      );
      return resto.length === l.length ? l : resto;
    });
  }, []);

  const markRead = useCallback(
    (peerId: string) => {
      if (!meId) return;
      const marcar = ehGrupo(peerId)
        ? import("@/lib/chat-grupos.functions").then((m) =>
            m.grupoMarcarLida({ data: { grupoId: idDoGrupo(peerId) } }),
          )
        : chatMarkRead({ data: { peerId } });
      void marcar.then(() => setPulse((p) => p + 1)).catch(() => {});
    },
    [meId],
  );

  /* O número que os badges mostram.
     Desconta a conversa que está na tela porque a marcação de lida vai ao
     servidor e só volta na próxima sondagem — sem descontar, o badge piscaria
     o número de uma mensagem que a pessoa acabou de ler na frente dela. */
  const naoLidasFora = useMemo(
    () => threads.reduce((sum, t) => sum + (naTela.has(t.peer) ? 0 : t.unread || 0), 0),
    [threads, naTela],
  );

  const value: ChatCtx = {
    presence,
    isOnline,
    situacaoDe,
    meuEstado,
    mudarMeuEstado,
    statusDe,
    meuStatus,
    mudarMeuStatus,
    threads,
    naoLidasFora,
    registrarNaTela,
    openWindows,
    minimized,
    openChat,
    closeChat,
    minimizeChat,
    sendMessage,
    respondendoA,
    responderA,
    editandoA,
    editarA,
    editarMensagem,
    edicoes,
    confirmarEdicoes,
    grupoDe,
    recarregarConversas,
    removidos,
    marcarRemovido,
    markRead,
    pulse,
    enviando,
    descartarEnvios,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** O mesmo objeto sem a chave — ou o próprio, se ela não estava lá (não redesenha à toa). */
function semChave<T>(
  r: Record<string, T | undefined>,
  chave: string,
): Record<string, T | undefined> {
  if (!r[chave]) return r;
  const resto = { ...r };
  delete resto[chave];
  return resto;
}

export function useChat() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useChat precisa do ChatProvider");
  return ctx;
}

/**
 * Hook de conversa: busca e sonda as mensagens com um contato.
 *
 * Devolve array por compatibilidade — dezenas de linhas fazem `messages.map` e
 * `messages.length` direto. O "está digitando" entra como propriedade do mesmo
 * array (`.peerDigitando`), que é o formato que não obriga a mexer em quem só
 * quer as mensagens.
 */
export type Conversa = MensagemDaConversa[] & {
  peerDigitando: boolean;
  /** Ainda há mensagens mais antigas no servidor: a tela as busca quando se sobe. */
  temMaisAntigas: boolean;
  carregandoAntigas: boolean;
  /** Busca a página de antes da mais antiga que a tela tem. */
  carregarAntigas: () => void;
  /**
   * Sobe até a mensagem da hora `iso` (a citada), buscando o que faltar.
   * `true` se a tela passou a ter uma mensagem dessa hora ou mais antiga.
   */
  carregarAte: (iso: string) => Promise<boolean>;
  /** Reage a uma mensagem desta conversa (`null` tira a minha); aparece na hora. */
  reagir: (mensagemId: string, emoji: string | null) => void;
  /** Só no grupo: quem está escrevendo agora, fora eu. */
  quemDigita: string[];
  /** Só no grupo: até onde cada membro leu — o ✓✓ (ver `vistoNoGrupo`). */
  leituras: LeituraNoGrupo[];
  /** Só no grupo: saí (ou fui tirado), ou o grupo foi apagado. Não chegam mais mensagens. */
  removido: "saiu" | "apagado" | null;
};

export type MensagemDaConversa = MensagemDoChat;

export function useConversation(peerId: string | null): Conversa {
  const { currentUser } = useFluxo();
  const { pulse, enviando, descartarEnvios, edicoes, confirmarEdicoes, marcarRemovido } = useChat();
  const [digitando, setDigitando] = useState(false);
  /* Só no grupo (08/12/2026). O "digitando" do grupo é uma lista de pessoas; o
     da conversa a dois continua o booleano `digitando`. */
  const [quemDigita, setQuemDigita] = useState<string[]>([]);
  const [leituras, setLeituras] = useState<LeituraNoGrupo[]>([]);
  const [removido, setRemovido] = useState<"saiu" | "apagado" | null>(null);
  const [messages, setMessages] = useState<readonly MensagemDaConversa[]>([]);
  const [inicioAlcancado, setInicioAlcancado] = useState(false);
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  /* A MINHA reação, antes de o servidor confirmar (por mensagem; `null` = tirei).
     Sai quando a conversa trazida do servidor já mostra o mesmo — ou se a ida
     falhar, e aí volta como estava. Reagir sem isto leva duas idas ao servidor
     (Railway nos EUA, banco no Azure) para o emoji aparecer. */
  const [palpites, setPalpites] = useState<Record<string, string | null>>({});
  const [recarregar, setRecarregar] = useState(0);
  const meId = currentUser?.id;
  const seenPeer = useRef<string | null>(null);

  /* A conversa que a tela tem — a janela recente MAIS as antigas carregadas ao
     subir — também num ref: as sondagens e as buscas de antigas rodam ao mesmo
     tempo, e cada uma precisa partir do que a outra acabou de gravar, não do
     que havia no último desenho. */
  const conhecidasRef = useRef<readonly MensagemDaConversa[]>([]);
  const inicioRef = useRef(false);
  const buscandoRef = useRef(false);
  const peerRef = useRef(peerId);
  peerRef.current = peerId;

  const aplicar = useCallback((conversa: readonly MensagemDaConversa[]) => {
    conhecidasRef.current = conversa;
    setMessages(conversa);
  }, []);
  const definirInicio = useCallback((v: boolean) => {
    inicioRef.current = v;
    setInicioAlcancado(v);
  }, []);

  useEffect(() => {
    if (!peerId || !meId) {
      aplicar([]);
      setDigitando(false);
      setQuemDigita([]);
      return;
    }
    let cancelled = false;
    const grupo = ehGrupo(peerId);
    /* O número da conversa que esta tela já tem (03/11/2026). Devolvido ao
       servidor, ele responde só "nada novo" enquanto ninguém gravar nela —
       sem ir ao banco. Ver `sinal-das-conversas.server`. A leitura forçada
       (abrir, mandar, ler, voltar à janela) vai sem ele e traz tudo. */
    let versao: string | undefined;
    const load = async (forcar = false) => {
      /* Janela escondida: não relê a conversa (14/10/2026 — ela ficava aberta
         o dia inteiro relendo a cada 1,5 s e pesava no banco). A lista de
         conversas continua lendo e avisando no Windows; ao voltar, relê na
         hora (ver `aoVoltar`). */
      if (!forcar && document.hidden) return;
      try {
        /* A mesma pergunta, para a pessoa ou para o grupo (08/12/2026) — o
           grupo responde também quem está escrevendo, até onde cada um leu e se
           eu ainda estou nele. */
        const res = grupo
          ? await (
              await import("@/lib/chat-grupos.functions")
            ).grupoConversa({
              data: { grupoId: idDoGrupo(peerId), versao: forcar ? undefined : versao },
            })
          : await (
              await import("@/lib/chat.functions")
            ).chatConversation({
              data: { peerId, versao: forcar ? undefined : versao },
            });
        if (cancelled) return;
        versao = res.versao;
        if ("removido" in res && res.removido) {
          setRemovido(res.removido);
          aplicar([]);
          definirInicio(true);
          setQuemDigita([]);
          return;
        }
        if (res.messages) {
          /* Janela cheia = há mais acima, e o que já foi carregado ao subir
             continua valendo. Janela que não veio cheia é a conversa inteira. */
          const cheia = res.temMais === true;
          aplicar(juntarJanela(conhecidasRef.current, res.messages, cheia));
          if (!cheia) definirInicio(true);
          setRemovido(null);
        }
        if ("digitando" in res) {
          setQuemDigita((antes) =>
            antes.join(",") === res.digitando.join(",") ? antes : res.digitando,
          );
          if (res.leituras) setLeituras(res.leituras);
        } else {
          setDigitando(res.peerDigitando === true);
        }
      } catch {
        /* ignore */
      }
    };
    if (seenPeer.current !== peerId) {
      aplicar([]);
      definirInicio(false);
      setDigitando(false);
      setQuemDigita([]);
      setLeituras([]);
      setRemovido(null);
      setPalpites({});
      seenPeer.current = peerId;
    }
    void load(true);
    const id = window.setInterval(() => void load(), 1500);
    const aoVoltar = () => {
      if (!document.hidden) void load(true);
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [peerId, meId, pulse, recarregar, aplicar, definirInicio]);

  /* Uma ida ao servidor pelas mensagens de antes da mais antiga que a tela tem.
     Só quando se sobe (30/11/2026): a sondagem continua trazendo só a janela
     recente. `false` = não havia o que buscar (já no começo, ou já buscando) ou
     a ida falhou. */
  const buscarUma = useCallback(
    async (ate?: string): Promise<boolean> => {
      const peer = peerRef.current;
      const primeira = conhecidasRef.current[0];
      if (!peer || !primeira || buscandoRef.current || inicioRef.current) return false;
      buscandoRef.current = true;
      setCarregandoAntigas(true);
      try {
        const r = ehGrupo(peer)
          ? await (
              await import("@/lib/chat-grupos.functions")
            ).grupoAntigas({
              data: { grupoId: idDoGrupo(peer), antesDe: primeira.created_at, ate },
            })
          : await (
              await import("@/lib/chat.functions")
            ).chatMensagensAntigas({
              data: { peerId: peer, antesDe: primeira.created_at, ate },
            });
        // Trocou de conversa enquanto a resposta vinha: ela não é desta tela.
        if (peerRef.current !== peer) return false;
        aplicar(acrescentarAntigas(conhecidasRef.current, r.messages));
        if (!r.temMais) definirInicio(true);
        return true;
      } catch {
        return false;
      } finally {
        buscandoRef.current = false;
        setCarregandoAntigas(false);
      }
    },
    [aplicar, definirInicio],
  );

  const carregarAntigas = useCallback(() => {
    void buscarUma();
  }, [buscarUma]);

  const carregarAte = useCallback(
    async (iso: string): Promise<boolean> => {
      const cobre = () => {
        const primeira = conhecidasRef.current[0];
        return !!primeira && primeira.created_at <= iso;
      };
      /* Cada ida traz até um teto de mensagens; uma citação muito antiga pode
         pedir mais de uma. O limite de voltas evita um laço sem fim se o
         servidor deixar de avançar. */
      for (let volta = 0; volta < 8; volta++) {
        // Uma busca da rolagem pode estar no ar: espera ela acabar em vez de desistir.
        for (let t = 0; buscandoRef.current && t < 100; t++)
          await new Promise((r) => window.setTimeout(r, 50));
        if (cobre()) return true;
        if (inicioRef.current) return false;
        if (!(await buscarUma(iso))) return false;
      }
      return cobre();
    },
    [buscarUma],
  );

  const reagir = useCallback(
    (mensagemId: string, emoji: string | null) => {
      if (!meId) return;
      setPalpites((p) => ({ ...p, [mensagemId]: emoji }));
      const soltar = () =>
        setPalpites((p) => {
          if (!(mensagemId in p)) return p;
          const resto = { ...p };
          delete resto[mensagemId];
          return resto;
        });
      const noGrupo = ehGrupo(peerRef.current);
      void (async () => {
        try {
          if (noGrupo) {
            const { reagirNoGrupo } = await import("@/lib/chat-grupos.functions");
            await reagirNoGrupo({ data: { mensagemId, emoji } });
          } else {
            const { reagirNaMensagem } = await import("@/lib/chat.functions");
            await reagirNaMensagem({ data: { mensagemId, emoji } });
          }
          // Relê já, em vez de esperar a próxima sondagem.
          setRecarregar((n) => n + 1);
          // Rede de segurança: o palpite não fica para sempre se a conversa não o confirmar.
          window.setTimeout(soltar, 15_000);
        } catch (e) {
          soltar();
          toast.error(e instanceof Error ? e.message : "Não foi possível reagir.");
        }
      })();
    },
    [meId],
  );

  // O servidor já mostra a mesma reação minha que o palpite: ele não precisa mais valer.
  useEffect(() => {
    setPalpites((p) => {
      const ids = Object.keys(p);
      if (ids.length === 0) return p;
      const resto = { ...p };
      let mudou = false;
      for (const id of ids) {
        const minha = messages.find((m) => m.id === id)?.reacoes?.find((r) => r.userId === meId);
        if ((minha?.emoji ?? null) === p[id]) {
          delete resto[id];
          mudou = true;
        }
      }
      return mudou ? resto : p;
    });
  }, [messages, meId]);

  /* O array e a marca viajam juntos porque a tela precisa dos dois no mesmo
     instante: mostrar "digitando" embaixo de uma lista de mensagens de outra
     conversa seria pior que não mostrar nada. `useMemo` para a identidade do
     array não mudar a cada render — `MessageList` rola até o fim quando
     `messages.length` muda, e um array novo a cada render remontaria isso. */
  // A conversa já trouxe do servidor as que estavam pendentes: saem da fila.
  useEffect(() => {
    if (enviando.length === 0) return;
    descartarEnvios(new Set(messages.map((m) => m.id)));
  }, [messages, enviando.length, descartarEnvios]);

  // Saí do grupo (ou ele foi apagado): o campo de escrever, que mora fora daqui, precisa saber.
  useEffect(() => {
    if (peerId && ehGrupo(peerId)) marcarRemovido(peerId, removido);
  }, [peerId, removido, marcarRemovido]);

  // O servidor já mostra o texto que eu editei: a edição otimista não precisa mais valer.
  useEffect(() => {
    if (Object.keys(edicoes).length === 0) return;
    confirmarEdicoes(messages);
  }, [messages, edicoes, confirmarEdicoes]);

  return useMemo(() => {
    /* Servidor + pendentes desta conversa, sem repetir.
       Uma pendente com anexo ainda subindo esconde a versão do servidor da mesma
       mensagem: aquela chega sem o arquivo, e trocar uma pela outra faria a
       imagem sumir e voltar. As pendentes vão no fim — são as mais novas. */
    const minhas = enviando.filter((e) => e.peer === peerId);
    const escondidas = new Set(
      minhas.filter((e) => !e.concluido && e.idNoServidor).map((e) => e.idNoServidor!),
    );
    const noServidor = new Set(messages.map((m) => m.id));
    // A minha reação que ainda não voltou do servidor entra por cima da dele.
    const comPalpite = (m: MensagemDaConversa): MensagemDaConversa =>
      meId && m.id in palpites
        ? { ...m, reacoes: comMinhaReacao(m.reacoes ?? [], meId, palpites[m.id] ?? null) }
        : m;
    // E o texto que eu acabei de editar, também por cima (08/12/2026).
    const editadas = comEdicoes(messages, edicoes, new Date().toISOString());
    const lista = [
      ...editadas.filter((m) => !escondidas.has(m.id)).map(comPalpite),
      ...minhas
        .filter((e) => !(e.concluido && e.idNoServidor && noServidor.has(e.idNoServidor)))
        .map((e) => e.mensagem),
    ] as Conversa;
    lista.peerDigitando = digitando;
    lista.temMaisAntigas = !inicioAlcancado;
    lista.carregandoAntigas = carregandoAntigas;
    lista.carregarAntigas = carregarAntigas;
    lista.carregarAte = carregarAte;
    lista.reagir = reagir;
    lista.quemDigita = quemDigita;
    lista.leituras = leituras;
    lista.removido = removido;
    return lista;
  }, [
    messages,
    digitando,
    enviando,
    peerId,
    palpites,
    edicoes,
    meId,
    inicioAlcancado,
    carregandoAntigas,
    carregarAntigas,
    carregarAte,
    reagir,
    quemDigita,
    leituras,
    removido,
  ]);
}
