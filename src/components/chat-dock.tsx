import { useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Minus, Search, X } from "lucide-react";
import { useFluxo } from "@/lib/fluxo-store";
import { useChat } from "@/lib/chat-store";
import {
  ChatAvatar,
  Composer,
  EmojiDoStatus,
  MessageList,
  OnlineDot,
  RotuloDeSituacao,
  SeletorDeStatus,
  TextoDoStatus,
} from "@/components/chat-ui";
import { AnimatePresence, motion } from "framer-motion";
import { useLancadoresRecolhidos } from "@/lib/lancadores";
import { useFecharAoSair } from "@/hooks/use-fechar-ao-sair";
import { AcoesDoChat } from "@/components/acoes-do-chat";
import {
  AvatarDoGrupo,
  BotaoNovoGrupo,
  MenuDoGrupo,
  ResumoDosMembros,
} from "@/components/chat-grupo";
import { ehGrupo } from "@/lib/conversa-do-chat";

/** Largura da janela de conversa — alargada para caber as ações do cabeçalho. */
const LARGURA = 380;

/**
 * Dock de chat. Botão no canto inferior direito (ACIMA do FAB ⚡) que expande
 * para cima a lista de contatos. Abrir um contato cria uma janela ancorada no
 * rodapé; minimizar deixa só a barra do cabeçalho; fechar remove.
 */
export function ChatDock() {
  const { users, currentUser, isAuthenticated } = useFluxo();
  const recolhido = useLancadoresRecolhidos();
  const {
    openWindows,
    minimized,
    openChat,
    closeChat,
    minimizeChat,
    isOnline,
    situacaoDe,
    threads,
    markRead,
    naoLidasFora,
    grupoDe,
  } = useChat();
  const [panelOpen, setPanelOpen] = useState(false);
  const [q, setQ] = useState("");
  /* O balão e a lista de conversas: clique fora deles ou Esc fecha a lista —
     ver `useFecharAoSair`. As janelas de conversa abertas não entram: elas
     ficam até quem as abriu fechar. */
  const lancadorRef = useRef<HTMLDivElement>(null);
  useFecharAoSair(lancadorRef, panelOpen, () => setPanelOpen(false));

  const others = useMemo(
    () => users.filter((u) => u.id !== currentUser.id),
    [users, currentUser.id],
  );
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const unreadByPeer = useMemo(
    () => new Map(threads.map((t) => [t.peer, t.unread || 0])),
    [threads],
  );

  /* Os grupos (08/12/2026), em cima das pessoas: o mais movimentado primeiro. */
  const grupos = useMemo(() => {
    const query = q.trim().toLowerCase();
    return threads
      .filter((t) => t.grupo && (!query || t.grupo.nome.toLowerCase().includes(query)))
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }, [threads, q]);

  const contacts = useMemo(() => {
    const list = [...others].sort((a, b) => {
      const oa = isOnline(a.id) ? 0 : 1;
      const ob = isOnline(b.id) ? 0 : 1;
      if (oa !== ob) return oa - ob;
      const ua = unreadByPeer.get(a.id) ?? 0;
      const ub = unreadByPeer.get(b.id) ?? 0;
      if (ua !== ub) return ub - ua;
      return a.name.localeCompare(b.name);
    });
    const query = q.trim().toLowerCase();
    return query ? list.filter((u) => u.name.toLowerCase().includes(query)) : list;
  }, [others, isOnline, unreadByPeer, q]);

  /* Recolher fecha a lista de contatos junto. O painel é irmão do botão, não
     filho: sem isto ele ficaria aberto na tela depois de o botão que o abre ter
     sumido, sem caminho normal para fechar. */
  useEffect(() => {
    if (recolhido) setPanelOpen(false);
  }, [recolhido]);

  /* Chegou um "chamar atenção", trator ou emoji: a conversa com quem mandou
     abre sozinha — ver `abrirConversa` em avisos-no-chat. */
  useEffect(() => {
    const aoPedir = (e: Event) => {
      const id = (e as CustomEvent<{ pessoaId: string }>).detail?.pessoaId;
      if (id) openChat(id);
    };
    window.addEventListener("fluxo:abrir-chat", aoPedir);
    return () => window.removeEventListener("fluxo:abrir-chat", aoPedir);
  }, [openChat]);

  const { expanded, collapsed } = useMemo(() => {
    const min = new Set(minimized);
    return {
      expanded: openWindows.filter((id) => !min.has(id)),
      collapsed: openWindows.filter((id) => min.has(id)),
    };
  }, [openWindows, minimized]);

  /* Marcar como lida o que chega com a janela aberta mudou-se para a lista de
     mensagens (`MessageList`, em chat-ui). Morava aqui e só valia para o dock:
     na página /chat, mensagem que chegava com a conversa aberta ficava como não
     lida até clicar de novo no contato. Lá ela vale para as duas portas. */

  if (!isAuthenticated) return null;

  const onlineCount = others.filter((u) => isOnline(u.id)).length;

  const open = (id: string) => {
    openChat(id);
    markRead(id);
    setPanelOpen(false);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-[120] hidden lg:block">
      {/* Janelas de conversa abertas — ancoradas no rodapé, à esquerda dos
          lançadores. O afastamento não é decorativo: o rótulo fixo "Clique —
          acesso rápido" tem ~125px e mora embaixo do raio, então ele avança
          para a esquerda muito além do próprio botão.

          Passou de 44 (176px) para 52 (208px) quando o botão de recolher foi
          para a borda direita: o raio deslocou ~48px para a esquerda e levou o
          rótulo junto, que passou a alcançar ~193px e encostaria nas janelas. */}
      <div className="pointer-events-none absolute bottom-0 right-52 flex flex-row-reverse items-end gap-3">
        <AnimatePresence initial={false}>
          {expanded.map((id) => {
            const grupo = ehGrupo(id) ? grupoDe(id) : undefined;
            const u = ehGrupo(id) ? undefined : userById.get(id);
            if (!u && !ehGrupo(id)) return null;
            return (
              <motion.div
                key={id}
                layout
                // Sobe do rodapé e desce ao sair — a janela vem de onde a barra
                // minimizada fica, então minimizar e reabrir formam um movimento
                // de ida e volta em vez de dois eventos sem relação.
                initial={{ opacity: 0, y: 60, scaleY: 0.85 }}
                animate={{ opacity: 1, y: 0, scaleY: 1 }}
                exit={{ opacity: 0, y: 60, scaleY: 0.85 }}
                transition={{ type: "spring", stiffness: 380, damping: 34, mass: 0.8 }}
                className="pointer-events-auto flex h-[460px] flex-col overflow-hidden rounded-t-xl border border-border bg-card shadow-2xl"
                style={{ transformOrigin: "bottom center", width: LARGURA }}
              >
                <header className="flex items-center gap-2 border-b border-border bg-sidebar px-3 py-2 text-sidebar-foreground">
                  {u ? (
                    <>
                      <div className="relative">
                        <ChatAvatar user={u} size={30} />
                        <span className="absolute -bottom-0.5 -right-0.5">
                          <OnlineDot situacao={situacaoDe(u.id)} />
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold">{u.name}</div>
                        <div className="flex min-w-0 items-center gap-1 text-[10px] opacity-90">
                          <RotuloDeSituacao situacao={situacaoDe(u.id)} />
                          <TextoDoStatus userId={u.id} comSeparador />
                        </div>
                      </div>
                      <AcoesDoChat peerId={id} />
                    </>
                  ) : (
                    /* Grupo (08/12/2026): a foto, o nome, quem está nele e o
                       menu do grupo no lugar das ações de pessoa. */
                    <>
                      <AvatarDoGrupo grupo={grupo} size={30} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold">
                          {grupo?.nome ?? "Grupo"}
                        </div>
                        <div className="truncate text-[10px] opacity-90">
                          <ResumoDosMembros grupo={grupo} />
                        </div>
                      </div>
                      <MenuDoGrupo peerId={id} aoSair={() => closeChat(id)} />
                    </>
                  )}
                  <span className="mx-0.5 h-4 w-px bg-white/20" aria-hidden />
                  <button
                    onClick={() => minimizeChat(id)}
                    className="rounded p-1 opacity-70 hover:bg-white/10 hover:opacity-100"
                    title="Minimizar"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => closeChat(id)}
                    className="rounded p-1 opacity-70 hover:bg-destructive hover:opacity-100"
                    title="Fechar"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </header>
                <MessageList peerId={id} compact />
                <Composer peerId={id} />
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Barras minimizadas — no rodapé, à esquerda dos lançadores.
          Mesmo afastamento das janelas acima, pelo mesmo motivo. */}
      {collapsed.length > 0 && (
        <div className="pointer-events-none absolute bottom-0 right-52 flex flex-row-reverse items-end gap-2">
          {/* Empurra as barras para não ficarem sob as janelas abertas.
              Animado porque a largura muda a cada janela que abre ou fecha —
              sem isso as barras dão um salto no meio da animação da janela. */}
          <motion.div
            animate={{ width: expanded.length * (LARGURA + 12) }}
            initial={false}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
          />
          <AnimatePresence initial={false}>
            {collapsed.map((id) => {
              const grupo = ehGrupo(id) ? grupoDe(id) : undefined;
              const u = ehGrupo(id) ? undefined : userById.get(id);
              if (!u && !ehGrupo(id)) return null;
              const unread = unreadByPeer.get(id) ?? 0;
              return (
                <motion.div
                  key={id}
                  layout
                  // A barra sobe assim que a janela desce: as duas animações se
                  // encadeiam e a conversa parece encolher para o rodapé.
                  initial={{ opacity: 0, y: 30 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 30 }}
                  transition={{ type: "spring", stiffness: 400, damping: 32 }}
                  className="pointer-events-auto flex w-[220px] items-center gap-2 rounded-t-xl border border-border bg-sidebar px-3 py-2 text-sidebar-foreground shadow-2xl"
                >
                  <button
                    onClick={() => open(id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    title="Abrir conversa"
                  >
                    {u ? (
                      <>
                        <div className="relative shrink-0">
                          <ChatAvatar user={u} size={28} />
                          <span className="absolute -bottom-0.5 -right-0.5">
                            <OnlineDot situacao={situacaoDe(u.id)} />
                          </span>
                        </div>
                        <span className="truncate text-xs font-semibold">{u.name}</span>
                        <EmojiDoStatus userId={u.id} className="text-xs" />
                      </>
                    ) : (
                      <>
                        <AvatarDoGrupo grupo={grupo} size={28} />
                        <span className="truncate text-xs font-semibold">
                          {grupo?.nome ?? "Grupo"}
                        </span>
                      </>
                    )}
                    {unread > 0 && (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                        {unread}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => closeChat(id)}
                    className="shrink-0 rounded p-0.5 opacity-70 hover:bg-destructive hover:opacity-100"
                    title="Fechar"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Launcher (acima do FAB) + painel de contatos */}
      <div ref={lancadorRef} className="pointer-events-auto absolute bottom-24 right-5">
        <AnimatePresence>
          {panelOpen && (
            <motion.div
              // Nasce no canto de baixo à direita — de onde o botão está — em vez
              // de surgir do centro. A origem faz o painel parecer sair do botão.
              initial={{ opacity: 0, y: 12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.7 }}
              style={{ transformOrigin: "bottom right" }}
              className="absolute bottom-full right-0 mb-3 flex max-h-[65vh] w-80 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-border bg-sidebar px-4 py-3 text-sidebar-foreground">
                <div>
                  <div className="text-sm font-semibold">Conversas</div>
                  <div className="text-[11px] opacity-70">{onlineCount} online agora</div>
                </div>
                {/* O meu status mora no topo da lista de quem eu vejo: é onde a
                  pessoa está pensando em conversa, e onde repara na própria bolinha. */}
                <SeletorDeStatus className="ml-auto mr-2" />
                <button
                  onClick={() => setPanelOpen(false)}
                  className="rounded-md p-1 opacity-80 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center gap-1.5 border-b border-border p-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Buscar pessoa ou grupo…"
                    className="w-full rounded-full border border-border bg-background py-1.5 pl-8 pr-3 text-xs outline-none focus:border-primary"
                  />
                </div>
                {/* Grupo novo (08/12/2026): cria e já abre a conversa. */}
                <BotaoNovoGrupo
                  compacto
                  aoCriar={(peer) => {
                    openChat(peer);
                    setPanelOpen(false);
                  }}
                />
              </div>
              <div className="flex-1 overflow-y-auto">
                {grupos.length > 0 && (
                  <>
                    <div className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      Grupos
                    </div>
                    {grupos.map((t) => (
                      <button
                        key={t.peer}
                        onClick={() => open(t.peer)}
                        className="flex w-full items-center gap-2.5 border-b border-border/50 px-3 py-2 text-left transition hover:bg-secondary/60"
                      >
                        <AvatarDoGrupo grupo={t.grupo} size={38} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{t.grupo!.nome}</div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            <ResumoDosMembros grupo={t.grupo} />
                          </div>
                        </div>
                        {t.unread > 0 && (
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">
                            {t.unread}
                          </span>
                        )}
                      </button>
                    ))}
                    <div className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      Pessoas
                    </div>
                  </>
                )}
                {contacts.map((u) => {
                  const unread = unreadByPeer.get(u.id) ?? 0;
                  return (
                    <button
                      key={u.id}
                      onClick={() => open(u.id)}
                      className="flex w-full items-center gap-2.5 border-b border-border/50 px-3 py-2 text-left transition hover:bg-secondary/60"
                    >
                      <div className="relative">
                        <span className={isOnline(u.id) ? "" : "opacity-60 grayscale"}>
                          <ChatAvatar user={u} size={38} />
                        </span>
                        <span className="absolute -bottom-0.5 -right-0.5">
                          <OnlineDot situacao={situacaoDe(u.id)} />
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{u.name}</span>
                          <EmojiDoStatus userId={u.id} className="text-sm" />
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {isOnline(u.id) ? (
                            <RotuloDeSituacao situacao={situacaoDe(u.id)} />
                          ) : (
                            u.jobTitle
                          )}
                        </div>
                      </div>
                      {unread > 0 && (
                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">
                          {unread}
                        </span>
                      )}
                    </button>
                  );
                })}
                {contacts.length === 0 && grupos.length === 0 && (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                    Ninguém encontrado.
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Recolhe junto com o raio, pelo botão que mora no `QuickFab`.
            Sai deslizando para a direita e encolhendo — o mesmo movimento e a
            mesma física de mola do raio (ver `quick-fab.tsx`), sem atraso
            entre os dois: mudar um valor aqui sem espelhar lá volta a
            dessincronizar. */}
        <AnimatePresence initial={false}>
          {!recolhido && (
            <motion.button
              key="balao"
              onClick={() => setPanelOpen((v) => !v)}
              initial={{ opacity: 0, x: 28, scale: 0.6 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.6 }}
              whileTap={{ scale: 0.9 }}
              transition={{ type: "spring", stiffness: 420, damping: 30, mass: 0.7 }}
              style={{ transformOrigin: "bottom right" }}
              /* `transition-[filter]` e não `transition`: o utilitário cheio do
                 Tailwind põe 150ms de transição CSS em transform/scale/opacity
                 — as MESMAS propriedades que o framer-motion escreve a cada
                 quadro. O navegador passava a perseguir cada valor com 150ms de
                 atraso, e o balão chegava bem depois do raio (que não tem a
                 classe). Aqui só o `filter` do hover precisa de transição. */
              className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl transition-[filter] hover:brightness-110"
              title="Chat"
            >
              {/* O ícone gira ao virar X — o botão responde, não só o painel. */}
              <motion.span
                key={panelOpen ? "fechar" : "abrir"}
                initial={{ rotate: -90, opacity: 0 }}
                animate={{ rotate: 0, opacity: 1 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="flex"
              >
                {panelOpen ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
              </motion.span>
              {/* Já desconta o que está numa conversa na tela — ver
                  `naoLidasFora` no chat-store, que é o mesmo número da
                  barra lateral. */}
              {!panelOpen && naoLidasFora > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground ring-2 ring-card">
                  {naoLidasFora}
                </span>
              )}
              {onlineCount > 0 && !panelOpen && (
                <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-success ring-2 ring-card" />
              )}
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
