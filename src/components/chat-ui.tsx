import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CheckCheck,
  ChevronDown,
  Clock3,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Smile,
  Video,
  X,
} from "lucide-react";
import { ESTADOS, INFO_DO_ESTADO, type SituacaoNoChat } from "@/lib/estado-do-chat";
import { toast } from "sonner";
import type { User } from "@/lib/fluxo-types";
import { filesToAttachments, isImage, openAttachment } from "@/lib/attachments";
import {
  pessoaOlhando,
  useChat,
  useConversation,
  type AnexoPendente,
  type MensagemDaConversa,
} from "@/lib/chat-store";
import { useFluxo } from "@/lib/fluxo-store";
import { UserAvatar } from "@/components/user-avatar";
import { lerAviso } from "@/lib/avisos-no-chat";
import {
  MAX_ANEXOS_POR_MENSAGEM,
  anexosDaMensagem,
  ehGrupo,
  idDoGrupo,
  juntarNomes,
  textoDoEvento,
  vistoNoGrupo,
  type AnexoNoChat,
  type CitadaNoChat,
} from "@/lib/conversa-do-chat";
import {
  AcoesDoBalao,
  CitacaoDaMensagem,
  FaixaDeEdicao,
  FaixaDeResposta,
  PilulaDeReacoes,
} from "@/components/chat-mensagem-extras";
import { REACOES_DO_AVATAR } from "@/lib/reacoes-do-avatar";
import { BotaoRecadoDeVoz } from "@/components/recado-de-voz";
import { BotaoGravarTela } from "@/components/gravar-tela";
import {
  ReprodutorDeAudio,
  ReprodutorDeVideo,
  ehAudio,
  ehVideo,
} from "@/components/reprodutor-de-midia";
import type { Attachment } from "@/lib/fluxo-types";
import { primeiroNome } from "@/integrations/iam/types";
import {
  DURACOES,
  EMOJIS_DE_STATUS,
  MAX_TEXTO_DO_STATUS,
  PRESETS_DE_STATUS,
  ateDaDuracao,
  hojeNoCampoDeData,
  rotuloDoAte,
  statusEmTexto,
  statusVigente,
  type Duracao,
  type StatusPersonalizado,
} from "@/lib/status-personalizado";

const EMOJIS = [
  "😀",
  "😁",
  "😂",
  "🤣",
  "😊",
  "😍",
  "😘",
  "😉",
  "😎",
  "🤩",
  "🥳",
  "🤔",
  "😴",
  "😅",
  "😭",
  "😡",
  "👍",
  "👎",
  "👏",
  "🙌",
  "🙏",
  "💪",
  "🔥",
  "✨",
  "🎉",
  "❤️",
  "💚",
  "💙",
  "💛",
  "⭐",
  "✅",
  "❌",
  "⚡",
  "☕",
  "🍺",
  "🚀",
  "💧",
  "🌳",
  "🚜",
  "📌",
  "👀",
  "🤝",
  "💯",
  "😬",
  "🥲",
  "😱",
  "🤷",
  "👋",
];

function initials(name: string) {
  return name
    .split(" ")
    .slice(0, 2)
    .map((s) => s.charAt(0))
    .join("")
    .toUpperCase();
}

export function ChatAvatar({ user, size = 40 }: { user?: User; size?: number }) {
  return (
    <UserAvatar
      nome={user?.name ?? ""}
      iniciais={user ? user.avatar || initials(user.name) : "?"}
      className="bg-primary text-primary-foreground"
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    />
  );
}

/** A bolinha de status: offline, ou o que a pessoa escolheu (disponível, ocupado, ausente). */
export function OnlineDot({ situacao }: { situacao: SituacaoNoChat }) {
  const info = INFO_DO_ESTADO[situacao];
  return (
    <span
      title={info.rotulo}
      className={`inline-block h-2.5 w-2.5 rounded-full ring-2 ring-card ${info.ponto}`}
    />
  );
}

/** O status por extenso, na cor dele. */
export function RotuloDeSituacao({ situacao }: { situacao: SituacaoNoChat }) {
  const info = INFO_DO_ESTADO[situacao];
  return <span className={info.texto}>{info.rotulo}</span>;
}

/**
 * O status personalizado de alguém, só o emoji (19/10/2026) — ao lado do nome
 * nas listas, onde não cabe o texto. O texto inteiro e o "até quando" ficam no
 * título (passar o mouse).
 */
export function EmojiDoStatus({ userId, className = "" }: { userId: string; className?: string }) {
  const { statusDe } = useChat();
  const s = statusDe(userId);
  if (!s) return null;
  const titulo = [statusEmTexto(s), rotuloDoAte(s.ate)].filter(Boolean).join(" · ");
  return (
    <span title={titulo} aria-label={titulo} className={`shrink-0 leading-none ${className}`}>
      {s.emoji || "💬"}
    </span>
  );
}

/** O status personalizado por extenso ("🚜 Em campo"), para cabeçalhos e cartões. */
export function TextoDoStatus({
  userId,
  comAte = false,
  comSeparador = false,
  className = "",
}: {
  userId: string;
  /** Mostra também "até 14:30" — no cabeçalho da conversa, onde cabe. */
  comAte?: boolean;
  /** Um "·" antes, para ficar ao lado de outro texto (o disponível/ocupado). */
  comSeparador?: boolean;
  className?: string;
}) {
  const { statusDe } = useChat();
  const s = statusDe(userId);
  if (!s) return null;
  const ate = rotuloDoAte(s.ate);
  return (
    <span
      title={[statusEmTexto(s), ate].filter(Boolean).join(" · ")}
      className={`inline-flex min-w-0 items-center gap-1 ${className}`}
    >
      {comSeparador && <span className="shrink-0 opacity-60">·</span>}
      {s.emoji && <span className="shrink-0">{s.emoji}</span>}
      {s.texto && <span className="truncate">{s.texto}</span>}
      {comAte && ate && <span className="shrink-0 opacity-70">· {ate}</span>}
    </span>
  );
}

/**
 * Onde a pessoa escolhe o próprio status.
 *
 * A lista abre num portal, e não dentro do painel: o painel de conversas tem
 * `overflow-hidden` (é o que arredonda os cantos da animação), e uma lista
 * absoluta lá dentro seria cortada na borda.
 *
 * (19/10/2026) O mesmo popover ganhou o status personalizado, no topo: o
 * status atual com Editar/Limpar, e o editor (emoji, texto, prontos e até
 * quando) no lugar da lista enquanto se edita — sem diálogo à parte, para não
 * empilhar duas camadas por cima do chat.
 */
export function SeletorDeStatus({ className = "" }: { className?: string }) {
  const { meuEstado, mudarMeuEstado, meuStatus, mudarMeuStatus } = useChat();
  const [aberto, setAberto] = useState(false);
  const [editando, setEditando] = useState(false);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    maxH: number;
  } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const painelRef = useRef<HTMLDivElement>(null);
  const info = INFO_DO_ESTADO[meuEstado];
  const statusAtual = statusVigente(meuStatus);

  useEffect(() => {
    if (!aberto) return;
    const fechar = () => {
      setAberto(false);
      setEditando(false);
    };
    const fora = (e: MouseEvent) => {
      const t = e.target as Node;
      if (painelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      fechar();
    };
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && fechar();
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    window.addEventListener("resize", fechar);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
      window.removeEventListener("resize", fechar);
    };
  }, [aberto]);

  const fecharTudo = () => {
    setAberto(false);
    setEditando(false);
  };

  const abrir = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const largura = 320;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - largura - 8));
    const embaixo = window.innerHeight - r.bottom - 14;
    const emCima = r.top - 14;
    /* O editor é mais alto que a lista: abre para o lado com mais espaço e
       rola por dentro se nem assim couber. Para cima, ancora pelo rodapé — o
       painel do chat mora no rodapé, e trocar a lista pelo editor não pode
       descolar o popover do botão. */
    setPos(
      embaixo >= 420 || embaixo >= emCima
        ? { top: r.bottom + 6, left, maxH: embaixo }
        : { bottom: window.innerHeight - r.top + 6, left, maxH: emCima },
    );
    setEditando(false);
    setAberto(true);
  };

  const limpar = () => {
    void mudarMeuStatus(null).catch(() =>
      toast.error("Não deu para limpar o status. Tente de novo."),
    );
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => (aberto ? fecharTudo() : abrir())}
        aria-haspopup="dialog"
        aria-expanded={aberto}
        title={
          statusAtual ? `Mudar meu status · ${statusEmTexto(statusAtual)}` : "Mudar meu status"
        }
        className={`inline-flex items-center gap-1.5 rounded-full border border-current/20 px-2 py-0.5 text-[11px] font-semibold transition hover:bg-white/10 ${className}`}
      >
        <span className={`h-2 w-2 rounded-full ${info.ponto}`} />
        {statusAtual?.emoji && <span className="leading-none">{statusAtual.emoji}</span>}
        {info.rotulo}
        <ChevronDown
          className={`h-3 w-3 opacity-70 transition-transform ${aberto ? "rotate-180" : ""}`}
        />
      </button>
      {aberto &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={painelRef}
            role="dialog"
            aria-label="Meu status"
            className="fixed z-200 w-80 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-2xl"
            style={{ top: pos.top, bottom: pos.bottom, left: pos.left, maxHeight: pos.maxH }}
          >
            {editando ? (
              <EditorDeStatusPersonalizado
                inicial={statusAtual}
                aoCancelar={() => setEditando(false)}
                aoSalvar={async (novo) => {
                  try {
                    await mudarMeuStatus(novo);
                    fecharTudo();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "Não deu para salvar o status.");
                  }
                }}
              />
            ) : (
              <>
                <div className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Status personalizado
                </div>
                {statusAtual ? (
                  <div className="mx-1 mb-1 flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-2">
                    <span className="text-lg leading-none">{statusAtual.emoji || "💬"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {statusAtual.texto}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {rotuloDoAte(statusAtual.ate) || "não limpa sozinho"}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditando(true)}
                      className="rounded-md px-1.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={limpar}
                      title="Limpar o status"
                      aria-label="Limpar o status"
                      className="rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditando(true)}
                    className="mx-1 mb-1 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-lg border border-dashed border-border px-2.5 py-2 text-left text-sm text-muted-foreground transition hover:border-primary/50 hover:bg-secondary/60 hover:text-foreground"
                  >
                    <Smile className="h-4 w-4" />
                    Definir um status…
                    <span className="ml-auto text-[11px]">🚜 🍽️ 🏖️</span>
                  </button>
                )}
                <div className="my-1 h-px bg-border" />
                <div className="px-2.5 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Meu status no chat
                </div>
                <div role="listbox" aria-label="Meu status no chat">
                  {ESTADOS.map((estado) => {
                    const i = INFO_DO_ESTADO[estado];
                    const sel = estado === meuEstado;
                    return (
                      <button
                        key={estado}
                        type="button"
                        role="option"
                        aria-selected={sel}
                        onClick={() => {
                          mudarMeuEstado(estado);
                          fecharTudo();
                        }}
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                          sel ? "bg-secondary" : "hover:bg-secondary/60"
                        }`}
                      >
                        <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${i.ponto}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{i.rotulo}</span>
                          <span className="block text-[11px] leading-snug text-muted-foreground">
                            {i.descricao}
                          </span>
                        </span>
                        {sel && <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * O editor do status personalizado: emoji, texto (até 60), os prontos e até
 * quando vale. Começa no status atual, quando há; escolher um pronto troca o
 * emoji, o texto e a duração de uma vez, e dá para ajustar antes de salvar.
 */
function EditorDeStatusPersonalizado({
  inicial,
  aoCancelar,
  aoSalvar,
}: {
  inicial: StatusPersonalizado | null;
  aoCancelar: () => void;
  aoSalvar: (s: StatusPersonalizado) => Promise<void>;
}) {
  const [emoji, setEmoji] = useState(inicial?.emoji || "💬");
  const [texto, setTexto] = useState(inicial?.texto ?? "");
  /* Quem edita um status que já existe mantém o "até" dele, a menos que
     escolha outra duração — reabrir para corrigir um erro de digitação não
     pode estender o almoço. */
  const [duracao, setDuracao] = useState<Duracao | "manter">(
    inicial ? (inicial.ate ? "manter" : "nunca") : "hoje",
  );
  const [data, setData] = useState(() => hojeNoCampoDeData());
  const [escolhendoEmoji, setEscolhendoEmoji] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const campoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    campoRef.current?.focus();
  }, []);

  const podeSalvar = texto.trim().length > 0 && !salvando;

  const salvar = async () => {
    if (!podeSalvar) return;
    setSalvando(true);
    const ate =
      duracao === "manter" ? (inicial?.ate ?? null) : ateDaDuracao(duracao, new Date(), data);
    try {
      await aoSalvar({ emoji, texto: texto.trim().slice(0, MAX_TEXTO_DO_STATUS), ate });
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-2 p-1.5">
      <div className="flex items-center justify-between px-1 pt-0.5">
        <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          Status personalizado
        </span>
        <button
          type="button"
          onClick={aoCancelar}
          className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
          aria-label="Voltar"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-1.5 py-1 focus-within:border-primary">
        <button
          type="button"
          onClick={() => setEscolhendoEmoji((v) => !v)}
          title="Escolher o emoji"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-lg hover:bg-secondary"
        >
          {emoji}
        </button>
        <input
          ref={campoRef}
          value={texto}
          maxLength={MAX_TEXTO_DO_STATUS}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void salvar();
            }
          }}
          placeholder="Qual é o seu status?"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
          {MAX_TEXTO_DO_STATUS - texto.length}
        </span>
      </div>

      {escolhendoEmoji && (
        <div className="grid grid-cols-10 gap-0.5 rounded-lg border border-border p-1">
          {EMOJIS_DE_STATUS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => {
                setEmoji(e);
                setEscolhendoEmoji(false);
              }}
              className={`grid h-7 place-items-center rounded text-base hover:bg-secondary ${
                e === emoji ? "bg-secondary" : ""
              }`}
            >
              {e}
            </button>
          ))}
        </div>
      )}

      <div>
        <div className="px-1 pb-0.5 text-[10px] font-semibold text-muted-foreground">Prontos</div>
        {PRESETS_DE_STATUS.map((p) => (
          <button
            key={p.texto}
            type="button"
            onClick={() => {
              setEmoji(p.emoji);
              setTexto(p.texto);
              setDuracao(p.duracao);
              campoRef.current?.focus();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-secondary/60"
          >
            <span className="w-5 text-center">{p.emoji}</span>
            <span className="flex-1">{p.texto}</span>
            <span className="text-[10px] text-muted-foreground">
              {DURACOES.find((d) => d.id === p.duracao)?.rotulo}
            </span>
          </button>
        ))}
      </div>

      <label className="block px-1">
        <span className="mb-0.5 block text-[10px] font-semibold text-muted-foreground">
          Limpar depois de
        </span>
        <select
          value={duracao}
          onChange={(e) => setDuracao(e.target.value as Duracao | "manter")}
          className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm outline-none focus:border-primary"
        >
          {inicial?.ate && <option value="manter">Manter ({rotuloDoAte(inicial.ate)})</option>}
          {DURACOES.map((d) => (
            <option key={d.id} value={d.id}>
              {d.rotulo}
            </option>
          ))}
        </select>
      </label>
      {duracao === "data" && (
        <input
          type="date"
          value={data}
          min={hojeNoCampoDeData()}
          onChange={(e) => setData(e.target.value)}
          aria-label="Até o dia"
          className="mx-1 w-[calc(100%-0.5rem)] rounded-md border border-border bg-background px-2 py-1 text-sm outline-none focus:border-primary"
        />
      )}

      <div className="flex justify-end gap-1.5 px-1 pb-0.5 pt-1">
        <button
          type="button"
          onClick={aoCancelar}
          className="rounded-md border border-border px-3 py-1 text-xs font-medium hover:bg-secondary"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={!podeSalvar}
          onClick={() => void salvar()}
          className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground hover:brightness-110 disabled:opacity-50"
        >
          {salvando ? "Salvando…" : "Salvar"}
        </button>
      </div>
    </div>
  );
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Meia-noite local do dia de `d`, em ms — a chave que junta mensagens do mesmo dia. */
function inicioDoDia(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * O rótulo do separador: "Hoje", "Ontem" ou a data por extenso.
 *
 * O dia da semana vem junto com a data ("Quarta-feira, 10 de setembro") porque
 * é assim que se lembra de uma conversa recente — "aquilo que falamos na
 * segunda". O ano só aparece quando não é o corrente; repetir "2026" em todo
 * separador é ruído.
 *
 * Arredonda em vez de truncar a diferença de dias: um dia com mudança de
 * horário tem 23 ou 25 horas, e truncar erraria o "Ontem" nesses dias.
 */
function rotuloDoDia(dia: Date, agora: Date): string {
  const dias = Math.round((inicioDoDia(agora) - inicioDoDia(dia)) / 86_400_000);
  if (dias === 0) return "Hoje";
  if (dias === 1) return "Ontem";
  const texto =
    dia.getFullYear() === agora.getFullYear()
      ? dia.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })
      : dia.toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

type DiaDaConversa = { chave: number; dia: Date; mensagens: MensagemDaConversa[] };

/** Fatia a conversa (já em ordem cronológica) em dias consecutivos. */
function agruparPorDia(mensagens: readonly MensagemDaConversa[]): DiaDaConversa[] {
  const dias: DiaDaConversa[] = [];
  for (const m of mensagens) {
    const d = new Date(m.created_at);
    const chave = inicioDoDia(d);
    const ultimo = dias[dias.length - 1];
    if (ultimo && ultimo.chave === chave) ultimo.mensagens.push(m);
    else dias.push({ chave, dia: d, mensagens: [m] });
  }
  return dias;
}

/** Lista de mensagens de uma conversa — com uma pessoa ou com um grupo (`g:<id>`). */
export function MessageList({ peerId, compact = false }: { peerId: string; compact?: boolean }) {
  const { currentUser, users } = useFluxo();
  const { markRead, registrarNaTela, responderA, editarA } = useChat();
  const messages = useConversation(peerId);
  const { temMaisAntigas, carregandoAntigas, carregarAntigas, carregarAte, reagir } = messages;
  const grupo = ehGrupo(peerId);
  const listaRef = useRef<HTMLDivElement>(null);
  const primeiroNomeDe = (id: string) =>
    primeiroNome(users.find((u) => u.id === id)?.name ?? "Alguém");

  // Também quando o balão de "digitando" aparece: ele nasce no fim da lista e,
  // numa conversa já rolada até embaixo, surgiria fora de vista.
  /* Rola SÓ a lista. Era `scrollIntoView`, que rola todo ancestral que puder
     — inclusive a página: na tela de Chat, cada mensagem nova (e cada
     sondagem) puxava a página inteira para baixo, barra lateral junto
     (relato do usuário, 08/10/2026).

     Pela ÚLTIMA mensagem, e não pela quantidade (30/11/2026): as antigas que
     chegam ao subir aumentam a quantidade, e isso puxava a pessoa de volta
     para o fim no meio da leitura. */
  const ultimaId = messages[messages.length - 1]?.id;
  const alguemDigitando = messages.peerDigitando || messages.quemDigita.length > 0;
  useEffect(() => {
    const el = listaRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ultimaId, alguemDigitando]);

  /* Entrou mensagem ANTES das que a pessoa está vendo (as antigas, ao subir):
     a lista cresce por cima e o que ela lia desceria junto. Corrige-se aqui,
     antes da pintura: a primeira mensagem do desenho anterior é a âncora, e a
     rolagem acompanha o quanto ela se mexeu. A posição é medida no conteúdo
     (não na janela), então rolar não a altera; o `overflow-anchor` do navegador
     fica desligado na lista para ele e esta correção não somarem. */
  const ancoraRef = useRef<{ peer: string; id: string; y: number } | null>(null);
  useLayoutEffect(() => {
    const lista = listaRef.current;
    if (!lista) return;
    const posicao = (el: HTMLElement) =>
      el.getBoundingClientRect().top - lista.getBoundingClientRect().top + lista.scrollTop;
    const antes = ancoraRef.current;
    if (antes && antes.peer === peerId) {
      const el = lista.querySelector<HTMLElement>(`[data-msg-id="${antes.id}"]`);
      if (el) {
        const delta = posicao(el) - antes.y;
        if (delta !== 0) lista.scrollTo({ top: lista.scrollTop + delta, behavior: "instant" });
      }
    }
    const primeira = lista.querySelector<HTMLElement>("[data-msg-id]");
    ancoraRef.current = primeira
      ? { peer: peerId, id: primeira.dataset.msgId!, y: posicao(primeira) }
      : null;
  });

  /* Chegou perto do topo: busca as antigas (30/11/2026). Só quando se sobe — a
     sondagem continua trazendo só as mais recentes. */
  const aoRolar = () => {
    const el = listaRef.current;
    if (el && el.scrollTop < 200 && temMaisAntigas && !carregandoAntigas) carregarAntigas();
  };

  /* A mensagem que acende (30/11/2026): clicar na citação de uma resposta leva
     até a original — rolando só a lista — e ela brilha por uns segundos. */
  const [brilho, setBrilho] = useState<string | null>(null);
  useEffect(() => {
    if (!brilho) return;
    const t = window.setTimeout(() => setBrilho(null), 2400);
    return () => window.clearTimeout(t);
  }, [brilho]);

  const destacar = (id: string): boolean => {
    const lista = listaRef.current;
    const el = lista?.querySelector<HTMLElement>(`[data-msg-id="${id}"]`);
    if (!lista || !el) return false;
    const r = el.getBoundingClientRect();
    const l = lista.getBoundingClientRect();
    const alvo = lista.scrollTop + (r.top - l.top) - (lista.clientHeight - r.height) / 2;
    lista.scrollTo({ top: Math.max(0, alvo), behavior: "smooth" });
    // Apaga e acende no quadro seguinte: clicar de novo na mesma citação reinicia o brilho.
    setBrilho(null);
    window.requestAnimationFrame(() => setBrilho(id));
    return true;
  };

  const irParaCitada = async (c: CitadaNoChat) => {
    if (c.indisponivel || destacar(c.id)) return;
    // Mais acima do que está carregado: sobe até ela, buscando o que faltar, e rola.
    if (c.created_at && (await carregarAte(c.created_at))) {
      // Espera o desenho com as mensagens que entraram.
      await new Promise<void>((r) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => r())),
      );
      if (destacar(c.id)) return;
    }
    toast.info("Não encontrei essa mensagem na conversa.");
  };

  // Esta conversa está na tela enquanto este componente existir — é o que o
  // som e os badges consultam para não avisar do que já está sendo lido.
  useEffect(() => registrarNaTela(peerId), [peerId, registrarNaTela]);

  /* A mais recente do outro lado ainda sem leitura.
     O id, e não um booleano, porque é ele que dispara a marcação de novo quando
     chega outra mensagem — um booleano que já era `true` não mudaria, e a nova
     ficaria sem marcar. */
  /* No grupo (08/12/2026) não há `read_at` por mensagem: o que conta é até onde
     EU li (`leituras`). A última não é minha e veio depois disso = há o que
     marcar. A minha última já basta: mandar mensagem marca como lido até ela. */
  const minhaLeitura = grupo
    ? (messages.leituras.find((l) => l.userId === currentUser.id)?.lidaAte ?? null)
    : null;
  const ultimaNaoLida = useMemo(() => {
    if (grupo) {
      const m = messages[messages.length - 1];
      if (!m || m.enviando || m.from_user_id === currentUser.id) return null;
      return !minhaLeitura || m.created_at > minhaLeitura ? m.id : null;
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.from_user_id === peerId && !m.read_at) return m.id;
    }
    return null;
  }, [messages, peerId, grupo, minhaLeitura, currentUser.id]);

  /* Conversa na tela + pessoa olhando = lida.

     Mora aqui, na lista, e não em quem abre a conversa: este componente só
     existe onde a conversa está de fato desenhada (janela do dock aberta ou a
     página /chat), então "montado" já responde metade da pergunta. A outra
     metade é `pessoaOlhando` — ver a nota lá sobre o app minimizado.

     E agora isso tem plateia: `lida_em` é o que acende o ✓✓ na tela de quem
     mandou. Marcar cedo demais seria dizer a alguém que foi lido o que não foi.

     O `focus` cobre a volta ao app: o que chegou com a janela minimizada fica
     não lido até a pessoa voltar, e aí é marcado de uma vez. */
  useEffect(() => {
    if (!ultimaNaoLida) return;
    const marcar = () => {
      if (pessoaOlhando()) markRead(peerId);
    };
    marcar();
    document.addEventListener("visibilitychange", marcar);
    window.addEventListener("focus", marcar);
    return () => {
      document.removeEventListener("visibilitychange", marcar);
      window.removeEventListener("focus", marcar);
    };
  }, [ultimaNaoLida, peerId, markRead]);

  const dias = useMemo(() => agruparPorDia(messages), [messages]);
  // Fora do memo de propósito: a conversa que fica aberta de um dia para o
  // outro precisa que o "Hoje" vire "Ontem", e isso depende da hora, não das
  // mensagens. A sondagem redesenha a cada 1,5s, o que basta.
  const agora = new Date();

  return (
    <div
      ref={listaRef}
      onScroll={aoRolar}
      // Desligado de propósito: a correção de rolagem de cima (`ancoraRef`) é a que vale.
      style={{ overflowAnchor: "none" }}
      className={`flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden ${compact ? "p-2" : "p-4"}`}
    >
      {/* O espaço do topo existe enquanto houver o que carregar, e só ele muda
          de aparência (o giro aparece ao buscar): se aparecesse e sumisse, a
          lista pularia a cada busca. */}
      {temMaisAntigas && messages.length > 0 && (
        <div
          className="flex h-6 shrink-0 items-center justify-center"
          aria-hidden={!carregandoAntigas}
        >
          {carregandoAntigas && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
      )}
      {messages.length === 0 && (
        <div className="m-auto text-center text-xs text-muted-foreground">
          {messages.removido === "apagado"
            ? "Este grupo foi apagado."
            : messages.removido === "saiu"
              ? "Você não faz mais parte deste grupo."
              : "Nenhuma mensagem ainda. Diga oi 👋"}
        </div>
      )}
      {/* Um bloco por dia, e não um separador solto entre mensagens: o
          separador é `sticky`, e o bloco é o que o limita. Solto, todos
          grudariam no topo ao mesmo tempo, empilhados — e o "Quarta-feira, 10
          de setembro", mais largo, apareceria por trás do "Hoje". Dentro do
          bloco, cada um sai de cena quando o dia dele acaba. */}
      {dias.map((d) => (
        <section key={d.chave} className="flex flex-col gap-1.5">
          <SeparadorDeDia rotulo={rotuloDoDia(d.dia, agora)} />
          {d.mensagens.map((m, j) => {
            const mine = m.from_user_id === currentUser.id;
            if (m.evento) return <LinhaDeEvento key={m.id} m={m} mine={mine} />;
            const anterior = d.mensagens[j - 1];
            /* No grupo, o nome de quem falou vai em cima do balão — na primeira
               de uma sequência dele; as seguintes já se entendem. */
            const autor =
              grupo &&
              !mine &&
              (!anterior ||
                anterior.from_user_id !== m.from_user_id ||
                !!anterior.evento ||
                !!lerAviso(anterior.body))
                ? primeiroNomeDe(m.from_user_id)
                : null;
            // Editar: só a minha, já no servidor, e que não seja aviso (08/12/2026).
            const editavel = mine && !m.enviando && !lerAviso(m.body);
            return (
              <Balao
                key={m.id}
                m={m}
                mine={mine}
                meuId={currentUser.id}
                autor={autor}
                visto={grupo && mine ? vistoNoGrupo(messages.leituras, m) : null}
                nomeDe={primeiroNomeDe}
                brilhando={brilho === m.id}
                aoResponder={() => responderA(peerId, m)}
                aoReagir={(emoji) => reagir(m.id, emoji)}
                aoEditar={editavel ? () => editarA(peerId, m) : undefined}
                aoIrParaCitada={(c) => void irParaCitada(c)}
              />
            );
          })}
        </section>
      ))}
      {messages.peerDigitando && <BalaoDigitando />}
      {messages.quemDigita.length > 0 && (
        <BalaoDigitando
          quem={juntarNomes(messages.quemDigita.map(primeiroNomeDe))}
          varios={messages.quemDigita.length > 1}
        />
      )}
    </div>
  );
}

/**
 * A linha do sistema no meio da conversa do grupo (08/12/2026): "Ana adicionou
 * Bruno", "Você mudou o nome do grupo". Sem balão, como os avisos.
 */
function LinhaDeEvento({ m, mine }: { m: MensagemDaConversa; mine: boolean }) {
  const { users, currentUser } = useFluxo();
  const nome = (id: string) =>
    id === currentUser.id ? "você" : primeiroNome(users.find((u) => u.id === id)?.name ?? "alguém");
  const autor = mine
    ? "Você"
    : primeiroNome(users.find((u) => u.id === m.from_user_id)?.name ?? "Alguém");
  return (
    <div data-msg-id={m.id} className="flex justify-center py-0.5">
      <span className="max-w-[90%] rounded-full border border-border bg-card px-3 py-1 text-center text-[11px] text-muted-foreground shadow-sm">
        {textoDoEvento(m.evento!, m.body, autor, nome)}
        <span className="ml-1.5 text-[9px] opacity-70">{fmtTime(m.created_at)}</span>
      </span>
    </div>
  );
}

/**
 * O dia no meio da conversa, como no WhatsApp.
 *
 * Gruda no topo enquanto se rola pelas mensagens daquele dia: numa conversa
 * longa, é o que diz de quando é o trecho na tela sem precisar voltar até o
 * separador. O fundo é opaco pelo mesmo motivo — ele passa por cima dos balões.
 */
function SeparadorDeDia({ rotulo }: { rotulo: string }) {
  return (
    <div
      role="separator"
      aria-label={rotulo}
      className="sticky top-0 z-10 flex justify-center py-1"
    >
      <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground shadow-sm">
        {rotulo}
      </span>
    </div>
  );
}

/**
 * "Eduardo chamou sua atenção", o trator e o emoji gigante, no meio da
 * conversa — como os avisos do WhatsApp, e não como balão. Ver `lerAviso`.
 */
function LinhaDeAviso({ m, mine }: { m: MensagemDaConversa; mine: boolean }) {
  const { users } = useFluxo();
  const aviso = lerAviso(m.body)!;
  const quem = mine
    ? "Você"
    : primeiroNome(users.find((u) => u.id === m.from_user_id)?.name ?? "Alguém");
  return (
    <div className="flex flex-col items-center gap-0.5 py-1">
      {aviso.tipo === "emoji" && <div className="text-5xl leading-none">{aviso.emoji}</div>}
      <span className="max-w-[90%] rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-center text-[11px] font-medium text-foreground">
        {aviso.tipo === "cutucada" &&
          `🔔 ${quem} ${mine ? "chamou a atenção" : "chamou sua atenção!"}`}
        {aviso.tipo === "trator" && (
          <>
            🚜 {quem} mandou um trator: <b>“{aviso.texto}”</b>
          </>
        )}
        {aviso.tipo === "emoji" && `${quem} mandou um emoji gigante`}
        {aviso.tipo === "avatar" &&
          `${REACOES_DO_AVATAR[aviso.reacao].emoji} ${quem} ${REACOES_DO_AVATAR[aviso.reacao].noChat}`}
        <span className="ml-1.5 text-[9px] text-muted-foreground">{fmtTime(m.created_at)}</span>
      </span>
    </div>
  );
}

function Balao({
  m,
  mine,
  meuId,
  autor,
  visto,
  nomeDe,
  brilhando,
  aoResponder,
  aoReagir,
  aoEditar,
  aoIrParaCitada,
}: {
  m: MensagemDaConversa;
  mine: boolean;
  meuId: string;
  /** No grupo: o primeiro nome de quem mandou, em cima do balão (só na primeira de uma sequência). */
  autor: string | null;
  /** No grupo, nas minhas: quem já viu (ver `vistoNoGrupo`). Fora do grupo, `null`. */
  visto: { lidos: string[]; total: number } | null;
  nomeDe: (userId: string) => string;
  /** Acabou de ser achada pela citação de uma resposta: brilha por uns segundos. */
  brilhando: boolean;
  aoResponder: () => void;
  aoReagir: (emoji: string | null) => void;
  /** Só nas minhas editáveis (08/12/2026). */
  aoEditar?: () => void;
  aoIrParaCitada: (c: CitadaNoChat) => void;
}) {
  if (lerAviso(m.body)) return <LinhaDeAviso m={m} mine={mine} />;
  const reacoes = m.reacoes ?? [];
  const minha = reacoes.find((r) => r.userId === meuId)?.emoji ?? null;
  return (
    <div
      data-msg-id={m.id}
      className={`flex flex-col ${mine ? "items-end" : "items-start"} ${reacoes.length > 0 ? "mb-2.5" : ""}`}
    >
      {autor && (
        <span className="mb-0.5 ml-2 max-w-[78%] truncate text-[10px] font-semibold text-muted-foreground">
          {autor}
        </span>
      )}
      <div
        className={`group/msg relative max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-sm ${
          mine
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm bg-secondary text-foreground"
        } ${brilhando ? "fluxo-brilho-msg" : ""}`}
      >
        {m.citada && (
          <CitacaoDaMensagem
            citada={m.citada}
            mine={mine}
            aoClicar={() => aoIrParaCitada(m.citada!)}
          />
        )}
        <AnexosDoBalao m={m} mine={mine} />
        {m.body && <div className="whitespace-pre-wrap break-words">{m.body}</div>}
        <div
          className={`mt-0.5 flex items-center justify-end gap-1 text-[9px] ${
            mine ? "text-primary-foreground/70" : "text-muted-foreground"
          }`}
        >
          {m.editada_em && (
            <span title={`Editada ${quandoLida(m.editada_em)}`} className="italic">
              editada ·
            </span>
          )}
          {fmtTime(m.created_at)}
          {/* Só nas minhas: o visto responde "a pessoa leu o que EU mandei".
              Nas dela a pergunta não existe — se está na minha tela, eu li. */}
          {mine &&
            (m.enviando ? (
              <Enviando />
            ) : visto ? (
              <VistoNoGrupo lidos={visto.lidos} total={visto.total} nomeDe={nomeDe} />
            ) : (
              <Visto lidaEm={m.read_at} />
            ))}
        </div>
        {reacoes.length > 0 && (
          <span className={`absolute -bottom-2.5 ${mine ? "right-2" : "left-2"}`}>
            <PilulaDeReacoes reacoes={reacoes} mine={mine} aoTirarMinha={() => aoReagir(null)} />
          </span>
        )}
        {/* Só na que já chegou ao servidor: a que está a caminho ainda não tem id para responder ou reagir. */}
        {!m.enviando && (
          <AcoesDoBalao
            mine={mine}
            minha={minha}
            aoResponder={aoResponder}
            aoReagir={aoReagir}
            aoEditar={aoEditar}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Os arquivos da mensagem (08/12/2026: podem ser vários). Uma foto aparece
 * grande, como sempre; duas ou mais viram uma grade de miniaturas (2 colunas
 * até 4 fotos, 3 depois disso). Recado de voz e vídeo tocam no balão (19/10/2026);
 * os outros arquivos são uma linha cada. Clicar abre a prévia.
 */
function AnexosDoBalao({ m, mine }: { m: MensagemDaConversa; mine: boolean }) {
  const anexos = anexosDaMensagem(m);
  if (anexos.length === 0) return null;
  const imagens = anexos.filter((a) => isImage(a.type));
  const audios = anexos.filter((a) => ehAudio(a.type));
  const videos = anexos.filter((a) => ehVideo(a.type));
  const outros = anexos.filter((a) => !isImage(a.type) && !ehAudio(a.type) && !ehVideo(a.type));
  const abrir = (a: AnexoNoChat) => openAttachment({ dataUrl: a.url, name: a.name || "arquivo" });
  return (
    <>
      {imagens.length === 1 && (
        <button type="button" onClick={() => abrir(imagens[0]!)} className="mb-1 block">
          <img
            src={imagens[0]!.url}
            alt={imagens[0]!.name || "imagem"}
            className="max-h-52 rounded-lg object-cover"
          />
        </button>
      )}
      {imagens.length > 1 && (
        <div
          className={`mb-1 grid w-60 max-w-full gap-1 ${imagens.length <= 4 ? "grid-cols-2" : "grid-cols-3"}`}
        >
          {imagens.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => abrir(a)}
              title={a.name}
              className="block aspect-square overflow-hidden rounded-lg"
            >
              <img src={a.url} alt={a.name || "imagem"} className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
      {audios.map((a) => (
        <ReprodutorDeAudio
          key={a.id}
          src={a.url}
          semente={a.name || m.id}
          variante={mine ? "primario" : "padrao"}
          className="mb-1"
        />
      ))}
      {videos.map((a) => (
        <ReprodutorDeVideo key={a.id} src={a.url} className="mb-1 min-w-[240px]" />
      ))}
      {outros.map((a) => (
        <button
          key={a.id}
          type="button"
          onClick={() => abrir(a)}
          className="mb-1 flex max-w-full items-center gap-1.5 rounded-md bg-black/10 px-2 py-1 text-left text-xs underline"
        >
          <Paperclip className="h-3 w-3 shrink-0" />
          <span className="truncate">{a.name || "arquivo"}</span>
        </button>
      ))}
    </>
  );
}

/**
 * Azul do ✓✓ lido, puxado para a cor do texto do balão.
 *
 * Um azul fixo não serve: o balão é `bg-primary`, que muda com a paleta e com
 * o tema — escuro com texto claro no modo claro, claro com texto escuro no
 * noturno. Misturar 35% da cor do texto leva o azul para o lado que contrasta
 * com o balão, qualquer que seja ele, sem perder o tom. Em `oklab` porque a
 * mistura em `oklch` giraria o matiz em direção ao da paleta.
 *
 * A cor é reforço, não o sinal: ✓ e ✓✓ já se distinguem pela forma, então
 * quem não distingue cor não perde a informação.
 */
const COR_LIDA = "color-mix(in oklab, var(--primary-foreground) 35%, oklch(0.62 0.19 250))";

/** "às 14:59" se foi hoje, "em 10/09 às 14:59" se foi outro dia. */
function quandoLida(iso: string): string {
  const d = new Date(iso);
  const hora = `às ${fmtTime(iso)}`;
  if (inicioDoDia(d) === inicioDoDia(new Date())) return hora;
  return `em ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hora}`;
}

/**
 * ✓ enviada, ✓✓ visualizada.
 *
 * Dois estados e não os três do WhatsApp (enviada / entregue / lida). O
 * "entregue" dele significa "chegou ao celular da pessoa", e aqui não existe
 * um aparelho que confirme recebimento — o mais perto seria "a pessoa estava
 * online", que é um palpite. Desenhar ✓✓ cinza com base em palpite ensinaria a
 * desconfiar do ✓✓ azul também.
 */
/** O relógio de "a caminho": a mensagem já está na conversa, mas o servidor ainda não confirmou. */
function Enviando() {
  return (
    <span title="Enviando…" className="inline-flex">
      <Clock3 className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">Enviando</span>
    </span>
  );
}

function Visto({ lidaEm }: { lidaEm: string | null }) {
  if (!lidaEm) {
    return (
      <span title="Enviada — ainda não visualizada" className="inline-flex">
        <Check className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">Não visualizada</span>
      </span>
    );
  }
  return (
    <span
      title={`Visualizada ${quandoLida(lidaEm)}`}
      className="inline-flex"
      style={{ color: COR_LIDA }}
    >
      <CheckCheck className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">Visualizada</span>
    </span>
  );
}

/**
 * O visto no grupo (08/12/2026): ✓ até TODOS os outros membros lerem, ✓✓ quando
 * todos leram. Quem já viu fica no título (passar o mouse).
 */
function VistoNoGrupo({
  lidos,
  total,
  nomeDe,
}: {
  lidos: readonly string[];
  total: number;
  nomeDe: (userId: string) => string;
}) {
  const todos = total > 0 && lidos.length >= total;
  const titulo = todos
    ? "Visualizada por todos"
    : lidos.length === 0
      ? "Enviada — ninguém visualizou ainda"
      : `Visualizada por ${lidos.length} de ${total}: ${juntarNomes(lidos.map(nomeDe))}`;
  return (
    <span title={titulo} className="inline-flex" style={todos ? { color: COR_LIDA } : undefined}>
      {todos ? (
        <CheckCheck className="h-3 w-3" aria-hidden="true" />
      ) : (
        <Check className="h-3 w-3" aria-hidden="true" />
      )}
      <span className="sr-only">{titulo}</span>
    </span>
  );
}

/**
 * Os três pontinhos.
 *
 * Desenhado como um balão de mensagem recebida — mesmo canto, mesma cor, mesma
 * borda — porque é isso que ele anuncia: a mensagem que está vindo. Um aviso em
 * texto ("Fulano está digitando") ocuparia uma linha inteira e envelheceria mal
 * quando a pessoa parasse no meio.
 *
 * `aria-live="polite"` para quem usa leitor de tela ouvir o aviso sem ter o
 * foco roubado; os pontos em si ficam escondidos da leitura, que é o texto do
 * `sr-only` que vale.
 */
function BalaoDigitando({ quem, varios = false }: { quem?: string; varios?: boolean }) {
  /* No grupo (08/12/2026), o nome de quem escreve vai em cima — os pontinhos
     sozinhos não diriam quem. */
  const texto = quem ? `${quem} ${varios ? "estão" : "está"} digitando…` : "Digitando…";
  return (
    <div className="flex flex-col items-start" aria-live="polite">
      {quem && (
        <span
          className="mb-0.5 ml-2 max-w-[78%] truncate text-[10px] text-muted-foreground"
          aria-hidden="true"
        >
          {texto}
        </span>
      )}
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm bg-secondary px-3 py-2.5 shadow-sm">
        <span className="sr-only">{texto}</span>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            aria-hidden="true"
            className="fluxo-ponto-digitando h-1.5 w-1.5 rounded-full bg-muted-foreground"
            // Atraso NEGATIVO: cada ponto entra já adiantado no ciclo, então a
            // onda existe no primeiro quadro. Positivo deixaria os três parados
            // esperando a vez na primeira volta.
            style={{ animationDelay: `${-1.2 + i * 0.16}s` }}
          />
        ))}
      </div>
    </div>
  );
}

/** Um arquivo no campo, esperando o Enter. `chave` só identifica a miniatura. */
type Pendente = AnexoPendente & { chave: string };

let contadorDePendentes = 0;
const comChave = (a: AnexoPendente): Pendente => ({
  ...a,
  chave: `p${(contadorDePendentes += 1)}`,
});
const semChaveDoPendente = ({ name, type, dataUrl }: Pendente): AnexoPendente => ({
  name,
  type,
  dataUrl,
});

/**
 * Campo de escrever mensagem, com emoji e anexos.
 *
 * (08/12/2026) Vários arquivos por mensagem (até `MAX_ANEXOS_POR_MENSAGEM`),
 * editar uma mensagem minha (o lápis do balão põe o texto aqui, com a faixa
 * "Editando mensagem") e o grupo — no grupo do qual saí, o campo vira o aviso.
 */
export function Composer({ peerId }: { peerId: string }) {
  const { sendMessage, respondendoA, responderA, editandoA, editarA, editarMensagem, removidos } =
    useChat();
  const { currentUser } = useFluxo();
  const [text, setText] = useState("");
  const textoRef = useRef(text);
  textoRef.current = text;
  /* A mensagem que esta conversa está respondendo (30/11/2026) — escolhida pelo
     botão do balão, na lista. Em ref também: a falha do envio devolve a resposta
     ao campo só se a pessoa não começou outra nesse meio tempo. */
  const resposta = respondendoA[peerId];
  const respostaRef = useRef(resposta);
  respostaRef.current = resposta;
  /* A mensagem minha que esta conversa está editando (08/12/2026). O que estava
     escrito no campo antes de começar a edição fica guardado e volta no fim. */
  const edicao = editandoA[peerId];
  const edicaoRef = useRef(edicao);
  edicaoRef.current = edicao;
  const rascunhoRef = useRef<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [pendentes, setPendentes] = useState<Pendente[]>([]);
  const pendentesRef = useRef(pendentes);
  pendentesRef.current = pendentes;
  /* Envios em fila, um depois do outro. Com o campo liberado na hora, dá para
     mandar "oi" e "tudo bem?" antes de o primeiro chegar — e sem a fila os dois
     disputariam o servidor e poderiam chegar invertidos. */
  const filaRef = useRef<Promise<void>>(Promise.resolve());
  const fileRef = useRef<HTMLInputElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);
  /* Gravando recado de voz: a pílula da gravação ocupa a linha inteira, como
     no WhatsApp, e o resto (emoji, anexo, campo) sai da frente. */
  const [gravandoVoz, setGravandoVoz] = useState(false);

  /* Pronto para digitar assim que a conversa abre.
     Depende de `peerId` e não de `[]`: trocar de contato remonta o conteúdo mas
     não o componente, e sem a dependência o foco ficaria na primeira conversa
     aberta da sessão. */
  useEffect(() => {
    campoRef.current?.focus({ preventScroll: true });
  }, [peerId]);

  // Começou uma resposta pelo balão: o cursor já vai para o campo.
  useEffect(() => {
    if (resposta) campoRef.current?.focus({ preventScroll: true });
  }, [resposta]);

  /* Começou a editar: o texto da mensagem vai para o campo, com o cursor no fim.
     Terminou (salvou ou desistiu): volta o que estava escrito antes. */
  const edicaoId = edicao?.id ?? null;
  useEffect(() => {
    if (edicaoId) {
      if (rascunhoRef.current === null) rascunhoRef.current = textoRef.current;
      const corpo = edicaoRef.current?.body ?? "";
      setText(corpo);
      window.requestAnimationFrame(() => {
        const c = campoRef.current;
        if (!c) return;
        c.focus({ preventScroll: true });
        c.setSelectionRange(corpo.length, corpo.length);
      });
    } else if (rascunhoRef.current !== null) {
      setText(rascunhoRef.current);
      rascunhoRef.current = null;
    }
  }, [edicaoId]);

  /* A dica do campo conforme a largura (30/11/2026). Na janela estreita do dock
     "Mensagem… (Ctrl+V cola um print)" não cabe: quebrava em duas linhas, ficava
     cortada e fazia aparecer a barrinha de rolagem. Estreito, vai só "Mensagem…"
     — a dica inteira continua no título do campo, ao passar o mouse. */
  const [campoLargo, setCampoLargo] = useState(true);
  const dica = edicao
    ? "Editar a mensagem…"
    : pendentes.length
      ? "Legenda (opcional)…"
      : campoLargo
        ? "Mensagem… (Ctrl+V cola um print)"
        : "Mensagem…";

  /* O campo cresce com o texto, até 112px, e só então rola (30/11/2026). Com
     `rows=1` fixo, uma frase de duas linhas ficava dentro de uma caixa de uma
     linha, com as setas de rolagem do sistema aparecendo no meio do campo. Sem
     o que rolar, a barra nem existe (`overflow-y: hidden`).

     VAZIO, a altura é a do `rows=1`, sem medir (08/12/2026). O `scrollHeight` de
     um campo vazio conta a DICA: ao abrir a conversa no dock, a dica longa
     quebrava em duas linhas, o campo nascia com duas linhas de altura e só
     voltava ao normal na primeira letra — a dica encurtava logo depois, mas a
     altura não era medida de novo. */
  const ajustarAltura = useCallback(() => {
    const c = campoRef.current;
    if (!c) return;
    if (!c.value) {
      c.style.height = "";
      c.style.overflowY = "hidden";
      return;
    }
    c.style.height = "auto";
    c.style.height = `${Math.min(c.scrollHeight, 112)}px`;
    c.style.overflowY = c.scrollHeight > 112 ? "auto" : "hidden";
  }, []);
  // `gravandoVoz`: o campo some (display: none) e volta com altura zero.
  useLayoutEffect(ajustarAltura, [text, gravandoVoz, dica, ajustarAltura]);

  /* A largura é medida antes da pintura, para a dica longa não aparecer cortada
     no primeiro quadro; e cada largura nova mede a altura de novo, porque o
     texto quebra em outro ponto. */
  useLayoutEffect(() => {
    const c = campoRef.current;
    if (!c) return;
    const medir = () => {
      setCampoLargo(c.clientWidth >= 270);
      ajustarAltura();
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(c);
    return () => ro.disconnect();
  }, [ajustarAltura]);

  /* Aviso de "estou digitando", no máximo uma vez a cada 2,5s.
     Sem a trava seria uma requisição por TECLA. A janela que o servidor usa
     para considerar o aviso válido é de 6 segundos — mais que o dobro deste
     intervalo — então um aviso perdido no caminho não apaga o indicador. */
  const ultimoAviso = useRef(0);
  const avisarDigitando = () => {
    const agora = Date.now();
    if (agora - ultimoAviso.current < 2500) return;
    ultimoAviso.current = agora;
    if (ehGrupo(peerId)) {
      void import("@/lib/chat-grupos.functions")
        .then((m) => m.grupoDigitando({ data: { grupoId: idDoGrupo(peerId) } }))
        .catch(() => {});
      return;
    }
    void import("@/lib/chat.functions")
      .then((m) => m.chatDigitando({ data: { peerId } }))
      .catch(() => {});
  };

  /* Salva a edição (08/12/2026). O campo volta ao rascunho na hora e o texto
     novo já aparece no balão (ver `editarMensagem` no chat-store); se a ida
     falhar, o balão volta ao texto de antes e o aviso diz por quê. */
  const salvarEdicao = () => {
    const m = edicao;
    if (!m) return;
    const corpo = text.trim();
    if (!corpo && anexosDaMensagem(m).length === 0) {
      toast.error("A mensagem não pode ficar vazia.");
      return;
    }
    editarA(peerId, null);
    campoRef.current?.focus({ preventScroll: true });
    if (corpo === (m.body ?? "").trim()) return;
    void editarMensagem(peerId, m.id, corpo).catch((e) => {
      toast.error(e instanceof Error ? e.message : "Não foi possível editar a mensagem.");
    });
  };

  /* O campo limpa NO ENTER, não quando o servidor responde.
     Limpava depois do `await`: o que a pessoa já estava digitando nesse meio
     tempo entrava no campo junto do "oi" e era apagado quando a resposta
     chegava — as primeiras letras da frase seguinte sumiam. A mensagem aparece
     na conversa na hora (ver `enviando` no chat-store), então nada se perde de
     vista. */
  const send = () => {
    if (edicao) {
      salvarEdicao();
      return;
    }
    const corpo = text.trim();
    const anexos = pendentes;
    if (!corpo && anexos.length === 0) return;
    const resp = resposta;
    setText("");
    setPendentes([]);
    if (resp) responderA(peerId, null);
    // O clique no botão de enviar tira o foco do campo; devolver é o que
    // permite escrever a próxima sem voltar ao mouse.
    campoRef.current?.focus({ preventScroll: true });

    filaRef.current = filaRef.current
      .then(() => sendMessage(peerId, corpo, anexos.map(semChaveDoPendente), resp))
      .catch(() => {
        // Devolve ao campo só se ele estiver vazio — nunca por cima do que a
        // pessoa já começou a escrever depois.
        // Lê pelo ref: o `text` desta função é o do momento do Enter, e o
        // campo pode ter mudado até a falha chegar.
        const devolvido = !textoRef.current.trim();
        if (devolvido) setText(corpo);
        if (anexos.length) setPendentes((p) => (p.length ? p : anexos));
        if (resp && !respostaRef.current) responderA(peerId, resp);
        toast.error(
          devolvido || !corpo
            ? "Não foi possível enviar. A mensagem voltou para o campo."
            : `Não foi possível enviar: "${corpo.length > 60 ? corpo.slice(0, 60) + "…" : corpo}"`,
        );
      });
  };

  /* Recado de voz (ao parar) e gravação de tela (ao "Enviar" da prévia),
     19/10/2026: saem direto, sem passar pelo campo — entram na mesma fila das
     mensagens, para não chegarem fora de ordem. Se falhar, o arquivo volta
     como anexo pendente e a pessoa manda de novo com Enter. */
  const enviarGravacao = (a: Attachment) => {
    const anexo: AnexoPendente = { name: a.name, type: a.type, dataUrl: a.dataUrl };
    const resp = resposta;
    if (resp) responderA(peerId, null);
    filaRef.current = filaRef.current
      .then(() => sendMessage(peerId, "", [anexo], resp))
      .catch(() => {
        setPendentes((p) => (p.length < MAX_ANEXOS_POR_MENSAGEM ? [...p, comChave(anexo)] : p));
        if (resp && !respostaRef.current) responderA(peerId, resp);
        toast.error("Não foi possível enviar a gravação. Ela voltou para o campo — tente de novo.");
      });
  };

  /* Vários arquivos de uma vez (08/12/2026): pelo clipe, arrastando ou colando.
     Passou do teto, entra o que cabe e o aviso diz quantos ficaram de fora. */
  const attach = async (files: FileList | File[] | null) => {
    if (!files?.length || edicaoRef.current) return;
    const lista = Array.from(files);
    const vagas = MAX_ANEXOS_POR_MENSAGEM - pendentesRef.current.length;
    if (vagas <= 0) {
      toast.error(`No máximo ${MAX_ANEXOS_POR_MENSAGEM} arquivos por mensagem.`);
      return;
    }
    if (lista.length > vagas) {
      const fora = lista.length - vagas;
      toast.error(
        `No máximo ${MAX_ANEXOS_POR_MENSAGEM} arquivos por mensagem — ${fora} ${fora === 1 ? "ficou" : "ficaram"} de fora.`,
      );
    }
    const { ok, rejected } = await filesToAttachments(lista.slice(0, vagas), currentUser.id);
    if (rejected.length) toast.error(`Muito grande: ${rejected.join(", ")}`);
    if (ok.length) {
      setPendentes((p) =>
        [
          ...p,
          ...ok.map((a) => comChave({ name: a.name, type: a.type, dataUrl: a.dataUrl })),
        ].slice(0, MAX_ANEXOS_POR_MENSAGEM),
      );
      campoRef.current?.focus({ preventScroll: true });
    }
  };

  /* Colar um print (Ctrl+V), como no WhatsApp (pedido do usuário, 14/10/2026).
     A imagem da área de transferência vira anexo pendente, com a prévia em
     cima do campo; Enter manda junto com o texto, se houver. Se o que foi
     copiado também tem texto (uma célula do Excel, um trecho do Word), o texto
     cola normal — só imagem pura é tratada como print. Várias imagens coladas
     de uma vez entram todas (08/12/2026). Editando, só texto. */
  const colar = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (edicaoRef.current) return;
    const dados = e.clipboardData;
    const imagens = Array.from(dados.items)
      .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
      .map((i) => i.getAsFile())
      .filter((f): f is File => !!f);
    if (imagens.length === 0 || dados.getData("text/plain")) return;
    e.preventDefault();
    const agora = new Date();
    const hora = `${String(agora.getHours()).padStart(2, "0")}${String(agora.getMinutes()).padStart(2, "0")}`;
    void attach(
      imagens.map((f, i) => {
        const ext = f.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
        const sufixo = imagens.length > 1 ? `-${i + 1}` : "";
        return new File([f], `print-${hora}${sufixo}.${ext}`, { type: f.type });
      }),
    );
  };

  /* Arrastar um arquivo ou print para cima do campo também anexa. */
  const [arrastando, setArrastando] = useState(false);

  /* Grupo do qual saí, ou que foi apagado (08/12/2026): não há mais onde escrever. */
  const removido = removidos[peerId];
  if (removido) {
    return (
      <div className="border-t border-border bg-card p-3 text-center text-xs text-muted-foreground">
        {removido === "apagado"
          ? "Este grupo foi apagado."
          : "Você não faz mais parte deste grupo."}
      </div>
    );
  }

  return (
    <div
      className="relative border-t border-border bg-card p-2"
      /* A faixa do conversor sai da frente aqui (`conversor/use-arraste-de-arquivo.ts`, 04/11/2026). */
      data-aceita-arquivo=""
      onDragOver={(e) => {
        if (edicao || !Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        setArrastando(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastando(false);
      }}
      onDrop={(e) => {
        if (edicao || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setArrastando(false);
        void attach(e.dataTransfer.files);
      }}
    >
      {arrastando && (
        <div className="pointer-events-none absolute inset-1 z-20 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-primary/10 text-sm font-semibold text-primary">
          Solte para anexar
        </div>
      )}
      {edicao && <FaixaDeEdicao mensagem={edicao} aoCancelar={() => editarA(peerId, null)} />}
      {resposta && !edicao && (
        <FaixaDeResposta mensagem={resposta} aoCancelar={() => responderA(peerId, null)} />
      )}
      {pendentes.length === 1 && !edicao && (
        <PreviaDeUmAnexo anexo={pendentes[0]!} aoTirar={() => setPendentes([])} />
      )}
      {pendentes.length > 1 && !edicao && (
        <PreviaDeVariosAnexos
          anexos={pendentes}
          aoTirar={(chave) => setPendentes((p) => p.filter((a) => a.chave !== chave))}
          aoTirarTodos={() => setPendentes([])}
        />
      )}

      {emojiOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setEmojiOpen(false)} />
          <div className="absolute bottom-14 left-2 z-20 grid w-64 grid-cols-8 gap-1 rounded-lg border border-border bg-popover p-2 shadow-xl">
            {EMOJIS.map((e) => (
              <button
                key={e}
                onClick={() => {
                  setText((t) => t + e);
                  setEmojiOpen(false);
                }}
                className="rounded p-1 text-lg hover:bg-secondary"
              >
                {e}
              </button>
            ))}
          </div>
        </>
      )}

      {/* Enquanto grava a voz, o resto da linha some com `hidden` em vez de
          sair da árvore: o botão de voz e o de gravar tela precisam continuar
          MONTADOS — desmontar no meio descartaria a gravação. Editando, saem o
          clipe, a gravação de tela e o microfone: a edição é só do texto. */}
      <div className="flex items-end gap-1.5">
        <button
          onClick={() => setEmojiOpen((v) => !v)}
          className={`rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground ${gravandoVoz ? "hidden" : ""}`}
          title="Emoji"
        >
          <Smile className="h-5 w-5" />
        </button>
        <button
          onClick={() => fileRef.current?.click()}
          className={`rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground ${gravandoVoz || edicao ? "hidden" : ""}`}
          title={`Anexar (até ${MAX_ANEXOS_POR_MENSAGEM} arquivos)`}
        >
          <Paperclip className="h-5 w-5" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            void attach(e.target.files ? Array.from(e.target.files) : null);
            e.target.value = "";
          }}
        />
        <textarea
          ref={campoRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            // Só quando há o que escrever: apagar a frase inteira não é digitar.
            // E editar não é escrever mensagem nova.
            if (e.target.value.trim() && !edicaoRef.current) avisarDigitando();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape" && edicaoRef.current) {
              // Esc desiste da edição, como o X da faixa.
              e.preventDefault();
              editarA(peerId, null);
            } else if (e.key === "Escape" && respostaRef.current) {
              // Esc desiste da resposta, como o X da faixa.
              e.preventDefault();
              responderA(peerId, null);
            }
          }}
          onPaste={colar}
          rows={1}
          title={
            edicao
              ? "Enter salva · Shift+Enter pula a linha · Esc cancela"
              : "Enter envia · Shift+Enter pula a linha · Ctrl+V cola um print"
          }
          placeholder={dica}
          className={`max-h-28 min-w-0 flex-1 resize-none overflow-y-hidden rounded-2xl border border-border bg-background px-3 py-2 text-sm leading-5 outline-none transition-shadow [scrollbar-width:thin] focus:border-primary focus:ring-2 focus:ring-primary/20 ${gravandoVoz ? "hidden" : ""}`}
        />
        <span className={gravandoVoz || edicao ? "hidden" : "contents"}>
          <BotaoGravarTela
            aoConcluir={enviarGravacao}
            rotulo={null}
            tamanhoIcone="h-5 w-5"
            className="rounded-md p-2"
          />
        </span>
        {/* Campo vazio: o botão da direita é o microfone, como no WhatsApp.
            Com texto ou anexo, volta a ser o enviar. Gravando, a pílula da
            gravação toma a linha. Editando, é sempre o salvar. */}
        {edicao ? (
          <button
            onClick={send}
            className="rounded-full bg-primary p-2.5 text-primary-foreground transition hover:brightness-110"
            title="Salvar a edição"
          >
            <Check className="h-4 w-4" />
          </button>
        ) : !gravandoVoz && (text.trim() || pendentes.length) ? (
          <button
            onClick={send}
            className="rounded-full bg-primary p-2.5 text-primary-foreground transition hover:brightness-110"
            title="Enviar"
          >
            <Send className="h-4 w-4" />
          </button>
        ) : null}
        {edicao || (!gravandoVoz && (text.trim() || pendentes.length)) ? null : (
          <BotaoRecadoDeVoz
            aoGravar={enviarGravacao}
            aoMudarGravando={setGravandoVoz}
            tamanhoIcone="h-5 w-5"
            className="rounded-full p-2"
          />
        )}
      </div>
    </div>
  );
}

/** Um arquivo esperando o Enter — com a prévia grande, como era antes de poder vários. */
function PreviaDeUmAnexo({ anexo, aoTirar }: { anexo: Pendente; aoTirar: () => void }) {
  return (
    <div className="mb-2 flex items-start gap-2 rounded-xl border border-border bg-secondary/50 p-2 text-xs">
      {isImage(anexo.type) ? (
        <img
          src={anexo.dataUrl}
          alt="Prévia da imagem"
          className="max-h-40 max-w-[60%] rounded-lg border border-border object-contain shadow-sm"
        />
      ) : ehAudio(anexo.type) ? (
        <ReprodutorDeAudio src={anexo.dataUrl} semente={anexo.name} className="max-w-[60%]" />
      ) : ehVideo(anexo.type) ? (
        <ReprodutorDeVideo src={anexo.dataUrl} className="max-h-40 max-w-[60%]" />
      ) : (
        <Paperclip className="h-4 w-4" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{anexo.name}</div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          Escreva uma legenda se quiser e aperte Enter para enviar.
        </div>
      </div>
      <button
        onClick={aoTirar}
        title="Tirar o anexo"
        className="rounded p-0.5 text-muted-foreground hover:text-destructive"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Vários arquivos esperando o Enter (08/12/2026): uma fileira de miniaturas, cada
 * uma com o seu X. A legenda continua no campo e vai junto, numa mensagem só.
 */
function PreviaDeVariosAnexos({
  anexos,
  aoTirar,
  aoTirarTodos,
}: {
  anexos: readonly Pendente[];
  aoTirar: (chave: string) => void;
  aoTirarTodos: () => void;
}) {
  return (
    <div className="mb-2 rounded-xl border border-border bg-secondary/50 p-2 text-xs">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="font-medium">
          {anexos.length} arquivos
          <span className="ml-1 font-normal text-muted-foreground">
            · legenda opcional, Enter envia tudo junto
          </span>
        </span>
        <button
          type="button"
          onClick={aoTirarTodos}
          title="Tirar todos"
          className="ml-auto rounded p-0.5 text-muted-foreground hover:text-destructive"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {anexos.map((a) => (
          <div key={a.chave} className="group/anexo relative h-14 w-14 shrink-0" title={a.name}>
            {isImage(a.type) ? (
              <img
                src={a.dataUrl}
                alt={a.name}
                className="h-full w-full rounded-lg border border-border object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 rounded-lg border border-border bg-background px-1 text-muted-foreground">
                {ehAudio(a.type) ? (
                  <Mic className="h-4 w-4" />
                ) : ehVideo(a.type) ? (
                  <Video className="h-4 w-4" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                <span className="w-full truncate text-center text-[9px]">{a.name}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => aoTirar(a.chave)}
              title="Tirar este arquivo"
              aria-label={`Tirar ${a.name}`}
              className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-border bg-card text-muted-foreground shadow transition hover:text-destructive"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
