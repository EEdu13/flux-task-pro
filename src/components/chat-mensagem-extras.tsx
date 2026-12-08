import { useMemo } from "react";
import { motion } from "framer-motion";
import { Pencil, Reply, SmilePlus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EscolherEmoji, ListaDeQuemReagiu } from "@/components/reacoes-da-tarefa";
import { primeiroNome } from "@/integrations/iam/types";
import { lembrarEmoji } from "@/lib/emojis";
import { trechoDaCitada, type CitadaNoChat, type ReacaoNoChat } from "@/lib/conversa-do-chat";
import { useFluxo } from "@/lib/fluxo-store";
import type { MensagemDaConversa } from "@/lib/chat-store";

/*
 * O que uma mensagem do chat ganhou em 30/11/2026: responder (a citação no topo
 * do balão e a faixa em cima do campo), reagir (os botões que aparecem ao passar
 * o mouse e a pílula com os emojis) — o mesmo desenho dos comentários do Mural.
 * Em 08/12/2026, editar: o lápis (só nas minhas) e a faixa "Editando mensagem".
 */

/** O primeiro nome de quem mandou, ou "Você" — como o chat chama cada um. */
function useNomeNoChat() {
  const { currentUser, users } = useFluxo();
  return (userId: string | null) =>
    userId === null
      ? "Mensagem"
      : userId === currentUser.id
        ? "Você"
        : primeiroNome(users.find((u) => u.id === userId)?.name ?? "Alguém");
}

/**
 * A mensagem respondida, no topo do balão. Clicar leva até ela (quem desenha a
 * lista é que sabe rolar: ver `aoClicar`). Se a original não está mais ao
 * alcance de quem lê, fica só o aviso.
 */
export function CitacaoDaMensagem({
  citada,
  mine,
  aoClicar,
}: {
  citada: CitadaNoChat;
  mine: boolean;
  aoClicar: () => void;
}) {
  const nome = useNomeNoChat();
  // O balão é `bg-primary` nas minhas e `bg-secondary` nas dos outros: a citação
  // escurece/clareia o fundo em vez de ter cor própria, e funciona nos dois temas.
  const base = mine ? "border-primary-foreground/70 bg-black/10" : "border-primary bg-foreground/5";
  if (citada.indisponivel) {
    return (
      <div className={`mb-1 rounded-lg border-l-4 px-2 py-1 text-xs italic opacity-70 ${base}`}>
        Mensagem indisponível
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={aoClicar}
      title="Ir para a mensagem"
      className={`mb-1 block w-full min-w-0 rounded-lg border-l-4 px-2 py-1 text-left text-xs transition-colors ${base} ${
        mine ? "hover:bg-black/20" : "hover:bg-foreground/10"
      }`}
    >
      <span className="block truncate font-semibold">{nome(citada.from_user_id)}</span>
      <span className="line-clamp-2 break-words opacity-80">{trechoDaCitada(citada)}</span>
    </button>
  );
}

/**
 * Reagir e Responder, ao lado do balão — só aparecem ao passar o mouse (ou ao
 * focar com o teclado). Moram DENTRO do balão, que é o grupo do hover, mas
 * ficam fora dele: o contêiner cobre a altura toda e leva o espaço do vão como
 * preenchimento, para o mouse não perder o hover a caminho do botão.
 */
export function AcoesDoBalao({
  mine,
  minha,
  aoResponder,
  aoReagir,
  aoEditar,
}: {
  mine: boolean;
  /** O emoji com que eu reagi a esta mensagem, se reagi. */
  minha: string | null;
  aoResponder: () => void;
  aoReagir: (emoji: string | null) => void;
  /** Só nas MINHAS mensagens editáveis (08/12/2026): sem ele, o lápis não aparece. */
  aoEditar?: () => void;
}) {
  const { currentUser } = useFluxo();
  const botao =
    "grid h-6 w-6 place-items-center rounded-full transition-colors hover:bg-secondary hover:text-foreground";
  return (
    <div
      className={`absolute inset-y-0 flex items-center opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/msg:opacity-100 ${
        mine ? "right-full pr-1.5" : "left-full pl-1.5"
      }`}
    >
      <div className="flex items-center gap-0.5 rounded-full border border-border bg-card p-0.5 text-muted-foreground shadow-sm">
        <EscolherEmoji
          atual={minha}
          align={mine ? "end" : "start"}
          aoEscolher={(e) => {
            if (e === minha) {
              aoReagir(null);
              return;
            }
            lembrarEmoji(currentUser.id, e);
            aoReagir(e);
          }}
        >
          <button
            type="button"
            title={minha ? "Trocar a reação" : "Reagir"}
            aria-label="Reagir à mensagem"
            className={botao}
          >
            <SmilePlus className="h-3.5 w-3.5" />
          </button>
        </EscolherEmoji>
        <button
          type="button"
          onClick={aoResponder}
          title="Responder"
          aria-label="Responder à mensagem"
          className={botao}
        >
          <Reply className="h-3.5 w-3.5" />
        </button>
        {aoEditar && (
          <button
            type="button"
            onClick={aoEditar}
            title="Editar"
            aria-label="Editar a mensagem"
            className={botao}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/** A pílula no canto do balão: os emojis mais usados e, se mais de um, o total. */
export function PilulaDeReacoes({
  reacoes,
  mine,
  aoTirarMinha,
}: {
  reacoes: readonly ReacaoNoChat[];
  mine: boolean;
  aoTirarMinha: () => void;
}) {
  const { currentUser, users } = useFluxo();
  const minha = reacoes.find((r) => r.userId === currentUser.id)?.emoji ?? null;
  // Eu primeiro, como nas outras listas de quem reagiu.
  const lista = useMemo(() => {
    const porId = new Map(users.map((u) => [u.id, u]));
    const eu = reacoes.filter((r) => r.userId === currentUser.id);
    const outros = reacoes.filter((r) => r.userId !== currentUser.id);
    return [...eu, ...outros].map((r) => ({ ...r, user: porId.get(r.userId) }));
  }, [reacoes, users, currentUser.id]);
  const topo = useMemo(() => {
    const conta = new Map<string, number>();
    for (const r of reacoes) conta.set(r.emoji, (conta.get(r.emoji) ?? 0) + 1);
    return [...conta.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([e]) => e);
  }, [reacoes]);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <motion.button
          type="button"
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: "spring", stiffness: 520, damping: 18 }}
          title="Ver quem reagiu"
          className="flex h-5 items-center gap-0.5 rounded-full bg-card pl-0.5 pr-1.5 text-[11px] font-semibold text-muted-foreground shadow-sm ring-1 ring-border transition hover:ring-primary/50"
        >
          <span className="flex -space-x-0.5">
            {topo.map((e) => (
              <span key={e} className="grid h-4 w-4 place-items-center text-[12px] leading-none">
                {e}
              </span>
            ))}
          </span>
          {lista.length > 1 && <span className="pl-0.5">{lista.length}</span>}
        </motion.button>
      </PopoverTrigger>
      <PopoverContent
        align={mine ? "end" : "start"}
        side="top"
        className="z-[460] w-64 rounded-xl p-0"
      >
        <ListaDeQuemReagiu
          lista={lista}
          topo={topo}
          ehEu={(r) => r.userId === currentUser.id}
          minha={minha}
          aoTirarMinha={aoTirarMinha}
        />
      </PopoverContent>
    </Popover>
  );
}

/** A faixa em cima do campo de escrever: a quem se está respondendo, e o X para desistir. */
export function FaixaDeResposta({
  mensagem,
  aoCancelar,
}: {
  mensagem: MensagemDaConversa;
  aoCancelar: () => void;
}) {
  const { currentUser } = useFluxo();
  const nome = useNomeNoChat();
  const ehMinha = mensagem.from_user_id === currentUser.id;
  return (
    <div className="mb-2 flex items-start gap-2 rounded-xl border border-border bg-secondary/50 p-2 text-xs">
      <Reply className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1 border-l-4 border-primary pl-2">
        <div className="truncate font-semibold">
          Respondendo a {ehMinha ? "você mesmo" : nome(mensagem.from_user_id)}
        </div>
        <div className="line-clamp-2 break-words text-muted-foreground">
          {trechoDaCitada(mensagem)}
        </div>
      </div>
      <button
        type="button"
        onClick={aoCancelar}
        title="Cancelar a resposta"
        aria-label="Cancelar a resposta"
        className="rounded p-0.5 text-muted-foreground hover:text-destructive"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * A faixa em cima do campo enquanto se edita uma mensagem minha (08/12/2026): o
 * texto de antes, para comparar, e o X para desistir (Esc faz o mesmo).
 */
export function FaixaDeEdicao({
  mensagem,
  aoCancelar,
}: {
  mensagem: MensagemDaConversa;
  aoCancelar: () => void;
}) {
  return (
    <div className="mb-2 flex items-start gap-2 rounded-xl border border-border bg-secondary/50 p-2 text-xs">
      <Pencil className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1 border-l-4 border-primary pl-2">
        <div className="truncate font-semibold">Editando mensagem</div>
        <div className="line-clamp-2 break-words text-muted-foreground">
          {trechoDaCitada(mensagem)}
        </div>
      </div>
      <button
        type="button"
        onClick={aoCancelar}
        title="Cancelar a edição (Esc)"
        aria-label="Cancelar a edição"
        className="rounded p-0.5 text-muted-foreground hover:text-destructive"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
