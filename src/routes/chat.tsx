import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { MessageSquare, Search } from "lucide-react";
import { FluxoLayout } from "@/components/fluxo-layout";
import { AcoesDoChat } from "@/components/acoes-do-chat";
import { useFluxo } from "@/lib/fluxo-store";
import { useChat } from "@/lib/chat-store";
import {
  AvatarDoGrupo,
  BotaoNovoGrupo,
  MenuDoGrupo,
  ResumoDosMembros,
} from "@/components/chat-grupo";
import { ehGrupo, textoDoEvento, type GrupoNaLista } from "@/lib/conversa-do-chat";
import { primeiroNome } from "@/integrations/iam/types";
import type { User } from "@/lib/fluxo-types";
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

export const Route = createFileRoute("/chat")({
  head: () => ({ meta: [{ title: "Chat · SGL - CONECTA" }] }),
  component: ChatPage,
});

function fmtWhen(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** Uma linha da lista: uma pessoa ou um grupo (08/12/2026). */
type Linha = {
  /** O id da pessoa, ou `g:<id>` do grupo. */
  id: string;
  nome: string;
  user?: User;
  grupo?: GrupoNaLista;
  last: string;
  when: string;
  unread: number;
  hasThread: boolean;
};

function ChatPage() {
  const { users, currentUser } = useFluxo();
  const { threads, isOnline, situacaoDe, markRead, grupoDe } = useChat();
  const [selected, setSelected] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const others = useMemo(
    () => users.filter((u) => u.id !== currentUser.id),
    [users, currentUser.id],
  );
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  // Junta threads existentes com todos os contatos (para começar conversa nova).
  // E os grupos (08/12/2026), que só existem na lista de conversas.
  const rows = useMemo(() => {
    const byPeer = new Map(threads.map((t) => [t.peer, t]));
    const nomeDe = (id: string) =>
      id === currentUser.id ? "você" : primeiroNome(userById.get(id)?.name ?? "alguém");
    const list: Linha[] = others.map((u) => {
      const t = byPeer.get(u.id);
      return {
        id: u.id,
        nome: u.name,
        user: u,
        last: t?.body ?? (t?.att_type ? "📎 Anexo" : ""),
        when: t?.created_at ?? "",
        unread: t?.unread ?? 0,
        hasThread: !!t,
      };
    });
    for (const t of threads) {
      if (!t.grupo) continue;
      const autor =
        t.from_user_id === currentUser.id
          ? "Você"
          : primeiroNome(userById.get(t.from_user_id)?.name ?? "Alguém");
      list.push({
        id: t.peer,
        nome: t.grupo.nome,
        grupo: t.grupo,
        last: t.evento
          ? textoDoEvento(t.evento, t.body, autor, nomeDe)
          : `${autor}: ${t.body || (t.att_type ? "📎 Anexo" : "")}`,
        when: t.created_at,
        unread: t.unread,
        hasThread: true,
      });
    }
    // ordena: com conversa (mais recente) primeiro, depois o resto alfabético
    list.sort((a, b) => {
      if (a.hasThread && b.hasThread) return a.when < b.when ? 1 : -1;
      if (a.hasThread) return -1;
      if (b.hasThread) return 1;
      return a.nome.localeCompare(b.nome);
    });
    const query = q.trim().toLowerCase();
    return query ? list.filter((r) => r.nome.toLowerCase().includes(query)) : list;
  }, [others, threads, q, currentUser.id, userById]);

  const peer = selected && !ehGrupo(selected) ? userById.get(selected) : undefined;
  const grupoAberto = selected && ehGrupo(selected) ? selected : null;
  const grupo = grupoAberto ? grupoDe(grupoAberto) : undefined;

  const select = (id: string) => {
    setSelected(id);
    markRead(id);
  };

  /* A página de Chat não rola: o quadro dela já ocupa a altura da tela, e
     quem rola são as duas listas por dentro. Qualquer coisa que pedisse
     rolagem — foco no campo, mensagem nova — descia a página inteira,
     barra lateral junto (relato do usuário, 08/10/2026). Trava ao entrar e
     devolve ao sair. */
  useEffect(() => {
    const raiz = document.documentElement;
    const antes = { html: raiz.style.overflow, body: document.body.style.overflow };
    window.scrollTo(0, 0);
    raiz.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      raiz.style.overflow = antes.html;
      document.body.style.overflow = antes.body;
    };
  }, []);

  return (
    <FluxoLayout title="Chat" breadcrumb="Conversas">
      <div className="mx-auto flex h-[calc(100dvh-8.5rem)] w-full max-w-[2200px] overflow-hidden rounded-2xl border border-border bg-card">
        {/* Lista de conversas */}
        <aside className="flex w-full max-w-[360px] flex-col border-r border-border">
          <div className="border-b border-border p-3">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">Conversas</span>
              <SeletorDeStatus />
            </div>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Pesquisar ou começar uma conversa"
                  className="w-full rounded-full border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
                />
              </div>
              {/* Grupo novo (08/12/2026): cria e já abre a conversa dele. */}
              <BotaoNovoGrupo compacto aoCriar={(id) => setSelected(id)} />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {rows.map((r) => {
              const active = selected === r.id;
              return (
                <button
                  key={r.id}
                  onClick={() => select(r.id)}
                  className={`flex w-full items-center gap-3 border-b border-border/60 px-3 py-2.5 text-left transition ${
                    active ? "bg-secondary" : "hover:bg-secondary/50"
                  }`}
                >
                  {r.user ? (
                    <div className="relative">
                      <ChatAvatar user={r.user} size={46} />
                      <span className="absolute -bottom-0.5 -right-0.5">
                        <OnlineDot situacao={situacaoDe(r.user.id)} />
                      </span>
                    </div>
                  ) : (
                    <AvatarDoGrupo grupo={r.grupo} size={46} />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-semibold">{r.nome}</span>
                        {r.user && <EmojiDoStatus userId={r.user.id} className="text-sm" />}
                      </span>
                      {r.when && (
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {fmtWhen(r.when)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-muted-foreground">
                        {r.last ||
                          (!r.user ? (
                            <ResumoDosMembros grupo={r.grupo} />
                          ) : isOnline(r.user.id) ? (
                            <RotuloDeSituacao situacao={situacaoDe(r.user.id)} />
                          ) : (
                            r.user.jobTitle
                          ))}
                      </span>
                      {r.unread > 0 && (
                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground">
                          {r.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Conversa aberta */}
        <section className="flex min-w-0 flex-1 flex-col bg-background/40">
          {grupoAberto ? (
            /* Grupo (08/12/2026): a foto, o nome, quem está nele e o menu. */
            <>
              <header className="flex items-center gap-3 border-b border-border bg-card px-4 py-2.5">
                <AvatarDoGrupo grupo={grupo} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{grupo?.nome ?? "Grupo"}</div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    <ResumoDosMembros grupo={grupo} max={6} />
                  </div>
                </div>
                <MenuDoGrupo peerId={grupoAberto} claro aoSair={() => setSelected(null)} />
              </header>
              <MessageList peerId={grupoAberto} />
              <Composer peerId={grupoAberto} />
            </>
          ) : !peer ? (
            <div className="grid flex-1 place-items-center p-6 text-center">
              <div className="max-w-sm space-y-2">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <MessageSquare className="h-6 w-6" />
                </span>
                <h3 className="text-sm font-semibold">Suas conversas</h3>
                <p className="text-xs text-muted-foreground">
                  Escolha alguém à esquerda para conversar. A bolinha mostra o status de cada
                  pessoa: verde disponível, vermelho ocupado, amarelo ausente e cinza offline.
                </p>
              </div>
            </div>
          ) : (
            <>
              <header className="flex items-center gap-3 border-b border-border bg-card px-4 py-2.5">
                <ChatAvatar user={peer} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{peer.name}</div>
                  <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                    <RotuloDeSituacao situacao={situacaoDe(peer.id)} />
                    <TextoDoStatus userId={peer.id} comAte comSeparador />
                  </div>
                </div>
                {/* As mesmas três do cabeçalho do dock, no topo da conversa. */}
                <AcoesDoChat peerId={peer.id} claro />
              </header>
              <MessageList peerId={peer.id} />
              <Composer peerId={peer.id} />
            </>
          )}
        </section>
      </div>
    </FluxoLayout>
  );
}
