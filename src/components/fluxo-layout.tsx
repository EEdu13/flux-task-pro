import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { fimDoPrazoEfetivo } from "@/lib/dias-uteis";
import { MEU_MES_LIBERADO } from "@/lib/meu-mes-liberado";
import { RETROSPECTIVA_DO_ANO_LIBERADA } from "@/lib/retrospectiva-liberada";
import { motion } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TravaScroll } from "@/components/trava-scroll";
import plantsilEmblema from "@/assets/plantsil-emblema.svg";
import {
  BarChart3,
  Bell,
  Building2,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Home,
  Inbox,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Target,
  Users,
  CheckSquare,
  Headphones,
  FileText,
  StickyNote,
  UserPlus,
  Flame,
  Contact,
  FolderKanban,
  MessageCircle,
  Newspaper,
  Gift,
  Trees,
  BadgeDollarSign,
  ClipboardList,
  ArrowRightLeft,
} from "lucide-react";
import { useSouDonoDasRecompensas } from "@/lib/use-recompensas";
import { useFluxo } from "@/lib/fluxo-store";
import { useChat } from "@/lib/chat-store";
import { roleLabels, type Notification as Aviso } from "@/lib/fluxo-types";
import { rumoDoAvisoDoMural, tituloDoAviso } from "@/lib/aviso";
import { avisarNoSistema } from "@/lib/aviso-do-sistema";
import { formatRelative, useTheme } from "@/lib/use-theme";
import { InlineTaskCreator } from "@/components/inline-task-creator";
import { ATALHOS_GRADE } from "@/lib/grade-atalhos";
import { tocarNotificacao } from "@/lib/sons";
import { desktopFlashTaskbar } from "@/lib/desktop";
import { X, Lock, Loader2 } from "lucide-react";
import { PlacarDoTopo } from "@/components/placar-do-topo";
import { DEPARTMENT_ROOMS } from "@/lib/rooms";
import { listRoomsPresence } from "@/lib/livekit-token.functions";
import { UserAvatar } from "@/components/user-avatar";
import { transicionar } from "@/components/transition-veil";
import { toast } from "sonner";
import { useCallInviter } from "@/lib/call-inviter-context";
import { abrirConversor } from "@/components/conversor/abrir";
import { CONVERSOR_ABERTO } from "@/lib/estrutura-liberada";
import { useTemEstrutura } from "@/lib/estrutura-cliente";
import { useNovidadesDoMural } from "@/lib/use-novidades-do-mural";

/** O brilho pulsando atrás do número de novidades do Mural (27/11/2026). */
function BrilhoDeNovidade() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-full bg-sidebar-primary opacity-70 motion-safe:animate-ping motion-safe:[animation-duration:2.2s]"
    />
  );
}

const nav: { to: string; label: string; icon: typeof Home }[] = [
  { to: "/", label: "Início", icon: Home },
  // Mural (14/10/2026): notícias, comunicados e aniversariantes.
  { to: "/mural", label: "Mural", icon: Newspaper },
  { to: "/chat", label: "Chat", icon: MessageCircle },
  { to: "/minhas-tarefas", label: "Minhas tarefas", icon: CheckSquare },
  { to: "/pack", label: "Pack diário", icon: Flame },
  { to: "/projetos", label: "Projetos", icon: FolderKanban },
  { to: "/inbox", label: "Caixa de entrada", icon: Inbox },
  { to: "/equipe", label: "Equipe", icon: Users },
  { to: "/contatos", label: "Contatos", icon: Contact },
  { to: "/atas", label: "Atas & Planos", icon: FileText },
  { to: "/metas", label: "Metas & Score", icon: Target },
  { to: "/calendario", label: "Calendário", icon: Calendar },
  // A retrospectiva do mês, como o Spotify Wrapped (19/10/2026).
  // Escondido até o lançamento — ver `meu-mes-liberado.ts`.
  ...(MEU_MES_LIBERADO ? [{ to: "/meu-mes", label: "Meu mês", icon: Gift }] : []),
  // A Retrospectiva do ano, com os anéis de crescimento (02/12/2026).
  ...(RETROSPECTIVA_DO_ANO_LIBERADA ? [{ to: "/meu-ano", label: "Meu ano", icon: Trees }] : []),
  // Sala de Realidade Virtual escondida por enquanto (16/10/2026): o avatar
  // foi para Configurações → Meu avatar e aparece no Início. A rota continua.
  { to: "/relatorios", label: "Relatórios", icon: BarChart3 },
  { to: "/configuracoes", label: "Configurações", icon: Settings },
];

/** Só entra no menu do dono do teste de recompensas. */
const NAV_RECOMPENSAS = { to: "/recompensas", label: "Recompensas", icon: BadgeDollarSign };

/** Estrutura do dia (Parte A): só para quem tem equipe de estrutura, logo depois de "Pack diário". */
const NAV_ESTRUTURA = { to: "/estrutura", label: "Estrutura do dia", icon: ClipboardList };

function openNotepad() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fluxo:notepad-open"));
  }
}

type Presenca = Record<string, { identity: string; name: string }[]>;

/** A última leitura de quem está em cada sala — sobrevive à troca de página. */
let presencaGuardada: { valor: Presenca; em: number } = { valor: {}, em: 0 };

export function FluxoLayout({
  title,
  breadcrumb,
  children,
  actions,
}: {
  title: string;
  breadcrumb?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const souDonoRecompensas = useSouDonoDasRecompensas();
  const temEstrutura = useTemEstrutura();
  const {
    users,
    currentUser,
    notifications,
    markNotifRead,
    markAllNotifsRead,
    openTask,
    tasks,
    isAuthenticated,
    restaurandoSessao,
    logout,
    recarregarPessoas,
    recarregarProjetos,
    sincronizar,
    sincronizarAvisos,
    topContactsForRoom,
  } = useFluxo();
  const { theme, toggle } = useTheme();
  const { naoLidasFora: chatNaoLidas } = useChat();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  /* Posts novos no Mural desde a última visita (27/11/2026): o número no item
     do menu, para chamar o pessoal a ver. Abrir o Mural zera. */
  const novidadesDoMural = useNovidadesDoMural(
    isAuthenticated ? currentUser.id : "",
    pathname === "/mural",
  );
  const navigate = useNavigate();
  const { ask: askInvite } = useCallInviter();
  const [notifOpen, setNotifOpen] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  const cliqueNoFundoRef = useRef(false);
  /** O mesmo evento do Esc: a grade decide se fecha ou pergunta antes. */
  const pedirFecharGrade = () => window.dispatchEvent(new CustomEvent("fluxo:quickcreate-esc"));
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("fluxo:sidebar-collapsed") === "1";
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [roomsQuickOpen, setRoomsQuickOpen] = useState(false);

  // Close mobile drawer and rooms quick panel whenever the route changes
  useEffect(() => {
    setMobileOpen(false);
    setRoomsQuickOpen(false);
  }, [pathname]);

  // Close rooms quick panel when clicking outside
  useEffect(() => {
    if (!roomsQuickOpen) return;
    if (typeof document === "undefined") return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        target &&
        !target.closest("[data-rooms-quick-panel]") &&
        !target.closest("[data-rooms-quick-toggle]")
      ) {
        setRoomsQuickOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [roomsQuickOpen]);

  // Lock body scroll while drawer is open
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (mobileOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [mobileOpen]);

  const [roomsOpen, setRoomsOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("fluxo:rooms-open") !== "0";
  });
  const [presence, setPresence] = useState<Presenca>(() => presencaGuardada.valor);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("fluxo:rooms-open", roomsOpen ? "1" : "0");
  }, [roomsOpen]);

  useEffect(() => {
    let cancelled = false;
    const roomNames = DEPARTMENT_ROOMS.map((r) => r.name);
    async function poll() {
      try {
        const res = await listRoomsPresence({ data: { rooms: roomNames } });
        presencaGuardada = { valor: res.presence, em: Date.now() };
        if (!cancelled) setPresence(res.presence);
      } catch {
        /* silent */
      }
    }
    /* O layout é montado a cada troca de página. Sem a memória de fora do
       componente, cada clique no menu disparava uma leitura na hora; agora
       só lê de imediato se a última passou dos 6 s do intervalo. */
    if (Date.now() - presencaGuardada.em > 6000) void poll();
    const id = window.setInterval(poll, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("fluxo:sidebar-collapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  const myNotifs = notifications.filter((n) => n.userId === currentUser.id);
  const unread = myNotifs.filter((n) => !n.read).length;

  const totalOnline = Object.values(presence).reduce((a, b) => a + b.length, 0);

  /* A sineta ganhou som e piscada.
   *
   * Até aqui ela era o único aviso do app que não avisava: chat, chamada e
   * chamar-atenção tocam e piscam há tempos, e uma tarefa atribuída pelo
   * supervisor mudava um número que só quem estivesse olhando veria. Era a
   * causa direta do "precisei dar CTRL+SHIFT+R e relogar para ver as
   * atividades".
   *
   * Mesma mecânica do chat, e pelos mesmos motivos: compara com o total
   * anterior, porque só SUBIR é notícia — a lista é relida periodicamente e
   * tocar por "maior que zero" viraria um alarme a cada volta até a pessoa
   * abrir a sineta. E a primeira leitura apenas semeia a base, senão entrar no
   * app com avisos de ontem por ler dispararia o som no login.
   *
   * `informativo` e não `critico`: pisca o botão na barra, não a janela. Uma
   * tarefa nova não interrompe o que a pessoa está fazendo — quem faz isso é
   * chamada e chamar-atenção, e a diferença entre os dois é o que mantém os
   * dois significando alguma coisa. */
  const naoLidasAnterioresRef = useRef<number | null>(null);
  useEffect(() => {
    const anterior = naoLidasAnterioresRef.current;
    naoLidasAnterioresRef.current = unread;
    if (anterior === null || unread <= anterior) return;
    tocarNotificacao();
    void desktopFlashTaskbar("informativo");
  }, [unread]);

  /* E cada aviso novo vira notificação do Windows, com o app fora de foco —
     "te deu uma tarefa", "te mencionou", "te adicionou a um projeto". O som e
     a piscada acima dizem que chegou algo; esta diz o quê, e o clique abre.

     Por id, e não pela contagem: é preciso saber QUAIS chegaram. A primeira
     leitura só semeia, pelo mesmo motivo do som. Uma leva grande (o pack de
     segunda-feira, dez tarefas) vira uma notificação só.

     O de projeto também relê os projetos: eles são lidos no login, e sem isso
     o clique levaria a um projeto que esta tela ainda não conhece. */
  const avisosVistosRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const meus = notifications.filter((n) => n.userId === currentUser.id);
    const vistos = avisosVistosRef.current;
    avisosVistosRef.current = new Set(meus.map((n) => n.id));
    if (!vistos) return;
    const novos = meus.filter((n) => !n.read && !vistos.has(n.id));
    if (novos.length === 0) return;

    if (novos.some((n) => n.type === "projeto")) {
      void acoesRef.current.recarregarProjetos().catch(() => {});
    }
    if (novos.length > 3) {
      void avisarNoSistema({
        titulo: `${novos.length} avisos novos no SGL - CONECTA`,
        corpo: novos
          .slice(0, 3)
          .map((n) => tituloDoAviso(n, users))
          .join(" · "),
        tag: "sineta",
      });
      return;
    }
    for (const n of novos) {
      void avisarNoSistema({
        titulo: tituloDoAviso(n, users),
        corpo: n.desc,
        tag: n.id,
        aoClicar: () => acoesRef.current.abrirAviso(n),
      });
    }
  }, [notifications, currentUser.id, users]);

  // Enquanto a janela confere se a sessão de antes da recarga continua valendo,
  // ainda não se sabe se a pessoa está fora. Ver `restaurandoSessao` no store.
  useEffect(() => {
    if (!isAuthenticated && !restaurandoSessao) navigate({ to: "/login" });
  }, [isAuthenticated, restaurandoSessao, navigate]);

  /* O indicador da espera só aparece depois de 300ms, e por um efeito.
     O atraso poupa o piscar da conferência rápida, que é a comum. E o efeito é
     obrigatório: o servidor desenha este layout vazio (lá ninguém está logado),
     e desenhar outra coisa já no primeiro render quebraria a hidratação. */
  const [esperaVisivel, setEsperaVisivel] = useState(false);
  useEffect(() => {
    if (!restaurandoSessao) return;
    const id = window.setTimeout(() => setEsperaVisivel(true), 300);
    return () => window.clearTimeout(id);
  }, [restaurandoSessao]);

  /* Sessão morta derruba para o login, como no Agendador.
   *
   * Não restaurar o login do `localStorage` resolveu a abertura do app, mas não
   * o caso de ficar dentro: o token da IAM vale 12h, e uma janela deixada
   * aberta de um dia para o outro seguia mostrando tudo montado enquanto o
   * servidor já recusava cada chamada — os erros só no console, a tela vazia
   * sem explicar por quê.
   *
   * `iamMe()` é o que responde essa pergunta sem lançar erro: devolve
   * `autenticado: false` quando não há cookie ou quando a IAM recusa o token.
   * O `iamResolve` guarda 60s em memória, então esta conferência quase nunca
   * chega a sair da máquina.
   *
   * Quando conferir: ao voltar para a janela e a cada 5 minutos. A primeira é
   * a que importa de verdade — o caso real é a pessoa voltando de manhã para
   * uma janela aberta desde ontem, e ela merece ver o login, não uma tela
   * quebrada. A segunda é a rede de segurança para quem deixa o app em foco.
   *
   * Falha NÃO desloga, de nenhum dos dois lados. Entre o navegador e o Fluxo,
   * o erro é engolido aqui embaixo. Entre o Fluxo e a IAM, `iamMe` devolve
   * `motivo: "indisponivel"` — e isto aqui precisa olhar o motivo, porque o
   * `autenticado` vem `false` do mesmo jeito. Por muito tempo este comentário
   * disse que falha de rede não deslogava, e era verdade só para o primeiro
   * lado: a IAM demorando mais de 15s ou respondendo 500 chegava aqui como
   * "sessão expirou", o `logout` apagava o cookie, e quem estivesse trocando de
   * janela naquele minuto caía. Derrubar alguém porque um servidor soluçou é
   * trocar um problema por outro pior; só a recusa da IAM tira a pessoa.
   *
   * Premissa registrada: a IAM está sempre ligada. Se um dia `IAM_ENABLED`
   * voltar a 0, o app cai no modo de demonstração — onde a pessoa entra sem
   * sessão e `iamMe()` responde `false` para todo mundo, porque não há o que
   * resolver. Esta vigilância então precisaria olhar `iamStatus()` antes de
   * armar, ou derrubaria a pessoa num laço de logout. */
  /* Abrir um aviso — da sineta ou da notificação do Windows. Um caminho só,
     para o clique na notificação levar ao mesmo lugar que o clique na sineta. */
  const abrirAviso = (n: Aviso) => {
    markNotifRead(n.id);
    /* Agenda travada (14/10/2026): abre o calendário no dia do compromisso,
       com ele aberto. Antes da sala, que o aviso também pode trazer. */
    if (n.type === "compromisso") {
      navigate({
        to: "/calendario",
        search: n.compromissoId ? { compromisso: n.compromissoId } : {},
      });
      return;
    }
    if (n.taskId) openTask(n.taskId);
    if (n.roomName) navigate({ to: "/salas/$roomName", params: { roomName: n.roomName } });
    if (n.type === "projeto") {
      navigate({ to: "/projetos", search: n.projectId ? { projeto: n.projectId } : {} });
    }
    // Comunicado e marcação no Mural (14/10/2026); desde 27/11/2026, direto no post.
    if (n.type === "comunicado" || n.type === "mural") navigate(rumoDoAvisoDoMural(n));
  };

  const acoesRef = useRef({
    logout,
    navigate,
    recarregarPessoas,
    recarregarProjetos,
    sincronizar,
    sincronizarAvisos,
    abrirAviso,
  });
  acoesRef.current = {
    logout,
    navigate,
    recarregarPessoas,
    recarregarProjetos,
    sincronizar,
    sincronizarAvisos,
    abrirAviso,
  };

  /* Tarefas e sineta chegam sozinhas.
     Antes disto, tudo o que outra pessoa fizesse — delegar uma tarefa, mandar
     um aviso — só aparecia no login seguinte. O relato foi exatamente esse: o
     supervisor criou atividades e só um recarregamento forçado com relogin
     trouxe elas.

     Duas rédeas, e a de foco é a que mais resolve: quem volta para o app depois
     de um tempo vê o estado atual imediatamente, que é justamente quando a
     defasagem incomoda. O relógio de 60s cobre quem fica com a janela aberta.

     Não confundir com os intervalos de chamada, presença e chat: aqueles estão
     calibrados para a latência Brasil↔EUA e não se mexe. Este é novo e existe
     para dados que antes não eram relidos nunca.

     Falha em silêncio de propósito — é uma atualização de fundo, e um aviso de
     erro a cada minuto sem rede seria pior que a defasagem. O botão de
     sincronizar na barra é o caminho que avisa. */
  /* Ritmo da releitura (14/10/2026). O banco estourou 5 vezes num dia: a lista
     completa (tarefas + conclusões + a equipe) era relida a cada minuto E a
     cada foco da janela — no app de mesa, todo alt-tab — e somou 15 mil
     leituras completas no dia. Agora:
       - a sineta (leve) segue a cada minuto, oculta ou não;
       - a lista completa, no máximo a cada 5 min com a janela à vista;
       - voltar para o app depois de 90 s fora relê na hora (alt-tab rápido não);
       - aviso novo que mexe nas tarefas pede a releitura na hora (ver
         `sincronizarAvisos`), então a tarefa delegada continua aparecendo em
         até um minuto. */
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelado = false;
    const COMPLETA_A_CADA_MS = 5 * 60_000;
    const FORA_PARA_RELER_MS = 90_000;
    const ENTRE_PEDIDOS_MS = 10_000;
    // O login acabou de carregar tudo.
    let ultimaCompleta = Date.now();
    let saiuEm = 0;

    const completa = () => {
      if (cancelado) return;
      ultimaCompleta = Date.now();
      void acoesRef.current.sincronizar().catch(() => {});
    };
    const soAvisos = () => {
      if (cancelado) return;
      void acoesRef.current.sincronizarAvisos().catch(() => {});
    };

    const relogio = () => {
      if (!document.hidden && Date.now() - ultimaCompleta >= COMPLETA_A_CADA_MS) completa();
      else soAvisos();
    };
    const aoSair = () => {
      if (!saiuEm) saiuEm = Date.now();
    };
    const aoFocar = () => {
      if (document.hidden) return aoSair();
      const longe = saiuEm ? Date.now() - saiuEm : 0;
      saiuEm = 0;
      if (longe >= FORA_PARA_RELER_MS && Date.now() - ultimaCompleta >= ENTRE_PEDIDOS_MS)
        completa();
    };
    // Pedido de fora do layout: o "Descartar" do aviso de falha de gravação e
    // o aviso novo que mexe nas tarefas.
    const aoPedir = () => {
      if (document.hidden) return soAvisos();
      if (Date.now() - ultimaCompleta >= ENTRE_PEDIDOS_MS) completa();
    };
    document.addEventListener("visibilitychange", aoFocar);
    window.addEventListener("focus", aoFocar);
    window.addEventListener("blur", aoSair);
    window.addEventListener("fluxo:sincronizar", aoPedir);
    const id = window.setInterval(relogio, 60_000);
    return () => {
      cancelado = true;
      document.removeEventListener("visibilitychange", aoFocar);
      window.removeEventListener("focus", aoFocar);
      window.removeEventListener("blur", aoSair);
      window.removeEventListener("fluxo:sincronizar", aoPedir);
      window.clearInterval(id);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelado = false;

    async function conferirSessao() {
      if (cancelado || document.hidden) return;
      try {
        const { iamMe } = await import("@/integrations/iam/auth.functions");
        const r = await iamMe();
        if (cancelado) return;
        // A IAM não respondeu: nada foi dito sobre a sessão. Tenta de novo depois.
        if (!r.autenticado && r.motivo === "indisponivel") return;
        if (!r.autenticado) {
          toast.error("Sua sessão expirou. Entre novamente.");
          acoesRef.current.logout();
          acoesRef.current.navigate({ to: "/login" });
          return;
        }
        /* Sessão viva: aproveita a volta para reler o quadro de pessoas.
           Ele só era buscado no login, então quem entrasse na empresa depois
           ficava invisível até você sair e voltar — e a mensagem dessa pessoa
           chegava de um remetente que a tela não sabia nomear. */
        await acoesRef.current.recarregarPessoas();
      } catch {
        /* sem rede: mantém a pessoa dentro e tenta de novo depois */
      }
    }

    const aoVoltar = () => {
      if (!document.hidden) void conferirSessao();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    const id = window.setInterval(() => void conferirSessao(), 5 * 60_000);
    return () => {
      cancelado = true;
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
      window.clearInterval(id);
    };
    /* Só `isAuthenticated` nas dependências, e as ações por ref.
       O objeto do store é um literal recriado a cada render (não há useMemo
       nele), então `logout` e `recarregarPessoas` mudam de referência o tempo
       todo. Listá-las aqui remontava o efeito a cada render: o setInterval era
       limpo e recriado antes de chegar aos 5 minutos, e a conferência
       periódica simplesmente nunca acontecia — só a de foco, que reatacha o
       ouvinte e por isso funcionava. */
  }, [isAuthenticated]);

  // global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (inField) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        /* Mesmo destino do botão da barra lateral, que é quem anuncia o
           atalho no próprio rótulo ("Criar tarefa (N)"). */
        void navigate({ to: "/criar-tarefa" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  // Sair passa pelo mesmo véu da entrada — a troca acontece escondida, e a
  // pessoa vê a despedida em vez de um piscar de tela.
  const sair = () =>
    void transicionar(
      { tipo: "saida", nome: currentUser.name, iniciais: currentUser.avatar },
      () => {
        logout();
        navigate({ to: "/login" });
      },
    );

  /* A conferência leva uma ida ao servidor, e se a IAM estiver lenta, mais.
     Tela vazia nesse meio-tempo parece app travado. */
  if (!isAuthenticated && restaurandoSessao && esperaVisivel) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-background text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" aria-label="Carregando" />
      </div>
    );
  }
  if (!isAuthenticated) return null;

  return (
    <div className="fluxo-app-root flex min-h-screen w-full bg-background text-foreground">
      {/* Mobile drawer backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        className={`fluxo-sidebar fixed inset-y-0 left-0 z-50 flex h-screen w-64 shrink-0 flex-col overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-sidebar text-sidebar-foreground transition-transform duration-200 lg:sticky lg:top-0 lg:z-auto lg:translate-x-0 lg:transition-[width] ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        } ${collapsed ? "lg:w-16" : "lg:w-60"}`}
      >
        {/* Coluna de ícones fixa.

            Cada ícone da barra — a marca, o "+", os do menu — tem o centro a
            32px da borda esquerda, NOS DOIS ESTADOS. Isso não sai de graça:
            enquanto a largura anima de 240px para 64px, qualquer
            `justify-center` mira um centro que está se movendo, e o ícone
            entra deslizando junto com a barra em vez de ficar parado. Por
            isso tudo aqui é ancorado à esquerda com padding fixo, e só o
            texto some.

            32px é o que o estado recolhido já fazia (64px de trilho, ícone no
            meio); quem mudou de lugar foi o estado aberto, que vinha 4px mais
            à esquerda. */}
        <div className="flex h-14 items-center gap-2 border-b border-sidebar-border pl-3.5 pr-3">
          {/* A marca no lugar do "F".

              O quadrado colorido saiu junto, e isso não é liberdade: o
              `--sidebar-primary` que o pintava é CLARO em todas as paletas
              (L de 0.62 a 0.97 — no Noir ele é quase branco), e o
              `bolabranca.png` é branco. Logo branca dentro de quadrado claro
              simplesmente não aparece. Já a barra lateral é escura em todas
              elas (L de 0.09 a 0.22), então o branco puro cai em cima de ~15:1
              em qualquer tema, sem depender de paleta nenhuma.

              36px onde o quadrado tinha 32: o desenho tem vazados internos e
              pesa menos que um bloco maciço do mesmo tamanho. É o mesmo ajuste
              ótico do login. De quebra, 36px é a medida do botão "Criar
              tarefa" logo abaixo quando a barra está recolhida — os dois se
              alinham sozinhos na coluna estreita. */}
          {/* O glow herda a cor do quadrado que saiu: `--sidebar-primary` é o
              mesmo token que pintava o fundo do "F". Em vez de sumir, a cor da
              paleta virou a luz em volta da marca — e continua trocando junto
              com o tema. No Noir, que é monocromático, ela é quase branca, e o
              halo sai branco: certo por construção, não por acidente.

              Duas camadas em vez de uma: a de 7px desenha a borda acesa, a de
              16px espalha o brilho. Uma sombra só ou fica dura demais na borda
              ou vira uma mancha sem foco. Proporcional às medidas do login
              (10 e 26px), ajustada para os 36px daqui. */}
          <img
            src={plantsilEmblema}
            alt="Plantsil Florestal"
            className="h-9 w-9 shrink-0 object-contain"
            style={{
              filter:
                "drop-shadow(0 0 7px color-mix(in oklab, var(--sidebar-primary) 50%, transparent)) drop-shadow(0 0 16px color-mix(in oklab, var(--sidebar-primary) 25%, transparent))",
            }}
          />
          {(!collapsed || mobileOpen) && (
            <>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">CONECTA</div>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded p-1 text-sidebar-foreground/70 hover:bg-sidebar-accent lg:hidden"
                aria-label="Fechar menu"
              >
                <X className="h-4 w-4" />
              </button>
              <ChevronDown className="hidden h-4 w-4 shrink-0 opacity-60 lg:block" />
            </>
          )}
        </div>

        {/* Aba dedicada, não modal: a planilha de criação é onde se passa um
            tempo preenchendo várias tarefas, e por cima de outra tela ela nunca
            teve a largura que a tabela pede. O "+ Nova" da barra de cima
            continua abrindo o modal, para quem só quer uma tarefa rápida. */}
        <button
          onClick={() => navigate({ to: "/criar-tarefa" })}
          title="Criar tarefa (N)"
          className={`mt-3 ml-3.5 inline-flex h-9 items-center gap-2 overflow-hidden whitespace-nowrap rounded-md bg-sidebar-primary pl-2.5 text-sm font-medium text-sidebar-primary-foreground shadow-sm transition hover:brightness-110 ${
            // Agora é uma aba: quando você está nela, o botão mostra isso.
            pathname === "/criar-tarefa" ? "ring-2 ring-sidebar-ring" : ""
          } ${collapsed ? "mr-3.5 pr-0" : "mr-3 pr-3"}`}
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!collapsed && (
            <>
              Criar tarefa
              <span className="ml-1 rounded bg-black/20 px-1 text-[9px] font-mono">N</span>
            </>
          )}
        </button>

        <nav className="mt-4 flex flex-col gap-0.5 px-2">
          {/* Recompensas (06/11/2026): aba do teste, só para o dono — ver
              `use-recompensas.ts`. */}
          {[
            ...nav.flatMap((n) => (n.to === "/pack" && temEstrutura ? [n, NAV_ESTRUTURA] : [n])),
            ...(souDonoRecompensas ? [NAV_RECOMPENSAS] : []),
          ].map((n) => {
            /* Minhas tarefas (22/10/2026: "cliquei em ver depois, esqueci e
               ficou perdido"): com atraso, o número é o das ATRASADAS, em
               vermelho, e fica ali até zerar; sem atraso, o das pendentes. */
            const atrasadasMinhas =
              n.to === "/minhas-tarefas"
                ? tasks.filter(
                    (t) =>
                      t.assigneeId === currentUser.id &&
                      t.status !== "concluida" &&
                      !!t.dueDate &&
                      Date.now() > fimDoPrazoEfetivo(t.dueDate),
                  ).length
                : 0;
            const active = pathname === n.to;
            /* No chat, o mesmo número do balão do dock: descontado da conversa
               que está aberta na tela, para não acender por uma mensagem que a
               pessoa está lendo naquele instante. */
            const badge =
              n.to === "/minhas-tarefas"
                ? atrasadasMinhas ||
                  tasks.filter((t) => t.assigneeId === currentUser.id && t.status !== "concluida").length
                : n.to === "/inbox"
                ? unread
                : n.to === "/chat"
                ? chatNaoLidas
                : n.to === "/mural"
                ? novidadesDoMural
                : undefined;
            /* O do Mural é convite, não pendência: nunca fica vermelho, mostra
               "9+" acima de 9 e tem um brilho pulsando para chamar o olho. */
            const ehNovidade = n.to === "/mural";
            const textoDoBadge = ehNovidade && badge && badge > 9 ? "9+" : badge;
            const corDoBadge =
              atrasadasMinhas && !ehNovidade
                ? "bg-destructive text-destructive-foreground"
                : "bg-sidebar-primary text-sidebar-primary-foreground";
            const tituloDoBadge = ehNovidade
              ? `${badge} ${badge === 1 ? "post novo" : "posts novos"} no Mural`
              : atrasadasMinhas
                ? `${atrasadasMinhas} tarefa(s) atrasada(s)`
                : undefined;
            return (
              <Link
                key={n.to}
                to={n.to}
                title={collapsed ? n.label : undefined}
                className={`relative flex h-8 items-center overflow-hidden rounded-md text-sm transition ${
                  collapsed ? "pr-2" : "pl-10.5 pr-3"
                } ${
                  active
                    ? "text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                }`}
              >
                {/* O fundo do item ativo é um único elemento compartilhado: o
                    `layoutId` faz o framer-motion deslizá-lo de um item para o
                    outro em vez de apagar aqui e acender ali. */}
                {active && (
                  <motion.span
                    layoutId="nav-ativo"
                    className="absolute inset-0 rounded-md bg-sidebar-accent"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                  />
                )}
                {/* Fora do fluxo de propósito. Enquanto o ícone era um item
                    flex, ao EXPANDIR o rótulo entrava numa linha que ainda
                    media 64px: o conteúdo estourava a caixa e só se acomodava
                    conforme a barra crescia — 200ms de tudo se ajeitando.
                    Absoluto em `left-4`, o texto não tem como alcançá-lo, e a
                    linha ganha altura fixa porque agora não há mais nada no
                    fluxo para dá-la quando recolhida. */}
                <span className="absolute left-4 top-1/2 -translate-y-1/2">
                  <n.icon className="h-4 w-4" />
                  {collapsed && badge ? (
                    <span
                      title={tituloDoBadge}
                      className={`absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-bold ${corDoBadge}`}
                    >
                      {ehNovidade && <BrilhoDeNovidade />}
                      <span className="relative">{textoDoBadge}</span>
                    </span>
                  ) : null}
                </span>
                {!collapsed && (
                  <>
                    {/* `truncate` + `min-w-0`: na barra estreita o rótulo
                        encolhe a zero e vai sendo revelado, em vez de forçar a
                        linha a ficar mais larga que a barra. */}
                    <span className="relative min-w-0 flex-1 truncate">{n.label}</span>
                    {badge ? (
                      <span
                        title={tituloDoBadge}
                        className={`relative ml-2 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${corDoBadge}`}
                      >
                        {ehNovidade && <BrilhoDeNovidade />}
                        <span className="relative">{textoDoBadge}</span>
                      </span>
                    ) : null}
                  </>
                )}
              </Link>
            );
          })}

          <button
            type="button"
            onClick={openNotepad}
            title={collapsed ? "Bloco de notas" : undefined}
            className={`relative flex h-8 items-center overflow-hidden rounded-md text-sm text-sidebar-foreground/80 transition hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground ${
              collapsed ? "pr-2" : "pl-10.5 pr-3"
            }`}
          >
            <StickyNote className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-400" />
            {!collapsed && <span className="min-w-0 flex-1 truncate text-left">Bloco de notas</span>}
          </button>

          {/* Conversor de arquivos (04/11/2026): abre a paleta por cima, como o
              bloco de notas — não é página. No celular a gaveta fecha antes,
              senão ficaria aberta por baixo (ela só fecha sozinha ao trocar de
              rota). */}
          {CONVERSOR_ABERTO && (
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                abrirConversor();
              }}
              title={collapsed ? "Conversor" : undefined}
              className={`relative flex h-8 items-center overflow-hidden rounded-md text-sm text-sidebar-foreground/80 transition hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground ${
                collapsed ? "pr-2" : "pl-10.5 pr-3"
              }`}
            >
              <ArrowRightLeft className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2" />
              {!collapsed && <span className="min-w-0 flex-1 truncate text-left">Conversor</span>}
            </button>
          )}

          {/* Salas Online — with submenu */}
          {(() => {
            const salasActive = pathname === "/salas" || pathname.startsWith("/salas/");
            if (collapsed) {
              return (
                <Link
                  to="/salas"
                  title="Salas Online"
                  className={`relative flex h-8 items-center overflow-hidden rounded-md pr-2 text-sm transition ${
                    salasActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                  }`}
                >
                  <span className="absolute left-4 top-1/2 -translate-y-1/2">
                    <Headphones className="h-4 w-4" />
                    {totalOnline > 0 && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-white">
                        {totalOnline}
                      </span>
                    )}
                  </span>
                </Link>
              );
            }
            return (
              <div>
                {/* O chevron ficava ANTES do fone e empurrava o ícone para
                    46px da borda, sozinho fora da coluna dos outros — e ao
                    recolher ele sumia e o fone dava um salto de 22px para a
                    esquerda. Passado para a direita, o fone entra na mesma
                    coluna de todo mundo e não se mexe mais. */}
                <div
                  className={`relative flex h-8 items-center overflow-hidden rounded-md pl-10.5 pr-3 text-sm transition ${
                    salasActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                  }`}
                >
                  <Headphones className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2" />
                  <Link to="/salas" className="min-w-0 flex-1 truncate">
                    Salas Online
                  </Link>
                  {totalOnline > 0 && (
                    <span className="ml-2 shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      {totalOnline} online
                    </span>
                  )}
                  <button
                    onClick={() => setRoomsOpen((v) => !v)}
                    className="ml-2 flex h-4 w-4 shrink-0 items-center justify-center opacity-70 hover:opacity-100"
                    aria-label={roomsOpen ? "Recolher salas" : "Expandir salas"}
                  >
                    {roomsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {roomsOpen && (
                  <ul className="mt-0.5 flex flex-col gap-0.5 pl-3">
                    {DEPARTMENT_ROOMS.map((r) => {
                      const parts = presence[r.name] ?? [];
                      const roomActive = pathname === `/salas/${r.name}`;
                      const onlineUserIds = new Set(
                        parts.map((p) => p.identity.split("-")[0]).filter(Boolean),
                      );
                      const top = topContactsForRoom(r.name, 5);
                      // Merge: top-called first, then any online people not yet listed
                      const shown = [...top];
                      for (const p of parts) {
                        const uid = p.identity.split("-")[0];
                        if (uid && uid !== currentUser.id && !shown.some((u) => u.id === uid)) {
                          const u = users.find((x) => x.id === uid);
                          if (u) shown.push(u);
                        }
                      }
                      const bubbles = shown.slice(0, 3);
                      return (
                        <li key={r.name}>
                          <div
                            className={`group flex items-center gap-2 rounded-md px-2 py-1 text-xs transition ${
                              roomActive
                                ? "bg-sidebar-accent/80 text-sidebar-accent-foreground"
                                : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                parts.length > 0 ? "bg-emerald-400" : "bg-sidebar-foreground/25"
                              }`}
                            />
                            <Link
                              to="/salas/$roomName"
                              params={{ roomName: r.name }}
                              className="flex-1 truncate uppercase tracking-wide hover:text-sidebar-accent-foreground"
                              title={`Entrar na sala ${r.label}${parts.length ? ` (${parts.length} online)` : ""}`}
                            >
                              {r.label}
                            </Link>
                            {bubbles.length > 0 && (
                              <div className="flex -space-x-1.5">
                                {bubbles.map((u) => {
                                  const isOnline = onlineUserIds.has(u.id);
                                  return (
                                    <button
                                      key={u.id}
                                      type="button"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (isOnline) {
                                          navigate({
                                            to: "/salas/$roomName",
                                            params: { roomName: r.name },
                                          });
                                          return;
                                        }
                                        askInvite(u.id, r.name, r.label);
                                        toast.success(
                                          `Chamando ${u.name.split(" ")[0]} para ${r.label}…`,
                                        );
                                      }}
                                      title={
                                        isOnline
                                          ? `${u.name} está na sala — entrar`
                                          : `Chamar ${u.name} para a sala ${r.label}`
                                      }
                                      className="relative flex h-5 w-5 items-center justify-center rounded-full border border-sidebar transition hover:z-10 hover:scale-110"
                                    >
                                      <UserAvatar
                                        nome={u.name}
                                        iniciais={u.avatar}
                                        className="h-full w-full text-[9px]"
                                      />
                                      {isOnline && (
                                        <span className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-emerald-400 ring-1 ring-sidebar" />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })()}
        </nav>

        <div className="mt-auto border-t border-sidebar-border p-3">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <UserAvatar
                nome={currentUser.name}
                iniciais={currentUser.avatar}
                className="h-9 w-9 text-xs"
              />
              <button
                onClick={sair}
                title="Sair"
                aria-label="Sair"
                className="botao-sair rounded-md p-1.5"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
          <div className="mb-2 flex items-center gap-2 rounded-md p-2">
            <UserAvatar
              nome={currentUser.name}
              iniciais={currentUser.avatar}
              className="h-9 w-9 text-xs"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{currentUser.name}</div>
              <div className="truncate text-[10px] text-sidebar-foreground/60">
                {roleLabels[currentUser.role]}
              </div>
            </div>
            <button
              onClick={sair}
              title="Sair"
              aria-label="Sair"
              className="botao-sair shrink-0 rounded-md p-1.5"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          {/* O seletor "Simular usuário" ficava aqui.

              Ele existia para trocar entre as nove pessoas do dado falso e
              testar cada perfil. Sem elas ele listaria uma única opção — quem
              está logado — e trocar para si mesmo não faz nada.

              Além de inútil, era arriscado: `setCurrentUserId` troca a
              identidade no cliente sem passar pela IAM, e o servidor confia no
              userId que o cliente manda. Numa tela de produção isso é um
              seletor de "seja outra pessoa". */}
            </>
          )}
        </div>
      </aside>

      {/* Alça de recolher o menu.

          Ela mora FORA da <aside> de propósito. A barra é um container de
          rolagem (`overflow-y-auto`), e um filho posicionado lá dentro rola
          junto com o menu — ou seja, o "meio" dele mudaria de lugar conforme
          a lista de salas abre e fecha. Presa na viewport, ela fica sempre no
          meio da altura da tela, que é o meio da barra.

          O `left` sai da largura da própria barra menos metade do botão: os
          28px do círculo ficam repartidos meio a meio sobre a borda, que é o
          que faz ela parecer uma aba puxada da lateral em vez de um botão
          solto por cima. E acompanha a mesma duração de 200ms da animação de
          largura da barra, senão ela chegaria antes ou depois da borda.

          Só no desktop: no celular a barra é uma gaveta, que abre pelo ☰ e
          fecha pelo X — recolher não significa nada ali. */}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
        aria-expanded={!collapsed}
        title={collapsed ? "Expandir menu" : "Recolher menu"}
        style={{ left: collapsed ? "calc(4rem - 14px)" : "calc(15rem - 14px)" }}
        className="fluxo-alca-menu fixed top-1/2 z-30 hidden h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-sidebar-border bg-sidebar text-sidebar-foreground/60 shadow-sm transition-[left,background-color,border-color,color,scale] duration-200 hover:scale-110 hover:border-primary/50 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:flex"
      >
        {collapsed ? (
          <ChevronRight className="h-3.5 w-3.5" />
        ) : (
          <ChevronLeft className="h-3.5 w-3.5" />
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="fluxo-topbar sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-card px-3 sm:gap-3 sm:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-secondary hover:text-foreground lg:hidden"
            aria-label="Abrir menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <Building2 className="hidden h-4 w-4 sm:block" />
            <span className="hidden sm:inline">Plantsil</span>
            {breadcrumb && (
              <>
                <span className="hidden sm:inline">/</span>
                <span className="hidden text-foreground/70 sm:inline">{breadcrumb}</span>
              </>
            )}
            <span className="hidden sm:inline">/</span>
            <span className="truncate font-medium text-foreground">{title}</span>
          </div>
          {/* Botão, e não mais um campo de texto.
              Havia duas buscas no app com alcances diferentes: esta caixa, que
              filtrava título, descrição e tag e saltava no escuro para Minhas
              Tarefas, e a paleta (Ctrl+K), que já procura ao vivo em tarefas,
              pessoas, salas, atas, notas e inbox. A caixa mais fraca ficava
              com os pixels mais valiosos da tela. Agora existe uma busca só, e
              este lugar continua sendo por onde se chega nela. */}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("fluxo:palette-open"))}
            title="Buscar em tudo (Ctrl+K)"
            className="ml-6 hidden flex-1 items-center gap-2 rounded-md border border-border bg-secondary/60 px-3 py-1.5 text-left text-sm text-muted-foreground transition hover:bg-secondary hover:text-foreground md:flex"
          >
            <Search className="h-4 w-4" />
            <span className="flex-1 truncate">Buscar tarefa, pessoa, sala, ata…</span>
            <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              Ctrl+K
            </kbd>
          </button>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            {actions}
            <button
              onClick={() =>
                window.dispatchEvent(new CustomEvent("fluxo:team-panel-open"))
              }
              title="Delegar rápido (Ctrl+E)"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/60 px-2 py-1.5 text-sm font-medium text-foreground transition hover:bg-secondary sm:px-2.5"
            >
              <UserPlus className="h-4 w-4" />
              <span className="hidden sm:inline">Delegar</span>
              <kbd className="ml-1 hidden rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground lg:inline">
                Ctrl+E
              </kbd>
            </button>
            <button
              onClick={() => setGridOpen(true)}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1.5 text-sm font-medium text-primary-foreground shadow-sm hover:brightness-110 sm:px-3"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Nova</span>
            </button>
            {/* Sincronizar agora.
                A releitura automática já roda ao focar a janela e a cada minuto,
                mas quem acabou de pedir uma tarefa por telefone não quer esperar
                o minuto — e, principalmente, quer VER que buscou. É o único
                caminho de sincronização que avisa quando falha; o automático
                engole o erro de propósito. */}
            <button
              onClick={() => {
                if (sincronizando) return;
                setSincronizando(true);
                void sincronizar()
                  .then(() => toast.success("Atualizado.", { id: "sincronizar", duration: 1400 }))
                  .catch(() =>
                    toast.error("Não foi possível atualizar.", {
                      id: "sincronizar",
                      description: "Verifique a conexão e tente de novo.",
                    }),
                  )
                  .finally(() => setSincronizando(false));
              }}
              disabled={sincronizando}
              title="Sincronizar agora — busca tarefas e avisos novos"
              aria-label="Sincronizar agora"
              className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${sincronizando ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={toggle}
              title={theme === "dark" ? "Modo claro" : "Modo escuro"}
              className="hidden h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:flex"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                aria-label="Notificações"
              >
                <Bell className="h-4 w-4" />
                {unread > 0 && (
                  <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-destructive-foreground">
                    {unread}
                  </span>
                )}
              </button>
              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} />
                  <div className="fixed right-2 top-14 z-40 w-[calc(100vw-1rem)] max-w-96 overflow-hidden rounded-lg border border-border bg-popover shadow-xl sm:absolute sm:right-0 sm:top-11 sm:w-96">
                    <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                      <div className="text-sm font-semibold">Notificações</div>
                      <div className="flex items-center gap-3 text-[11px]">
                        <button
                          onClick={() => markAllNotifsRead()}
                          className="font-medium text-primary hover:underline"
                        >
                          Marcar todas como lidas
                        </button>
                        <Link
                          to="/inbox"
                          onClick={() => setNotifOpen(false)}
                          className="text-muted-foreground hover:underline"
                        >
                          Ver tudo
                        </Link>
                      </div>
                    </div>
                    <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto">
                      {myNotifs.length === 0 && (
                        <li className="px-4 py-10 text-center text-xs text-muted-foreground">
                          Você está em dia. Sem novas notificações.
                        </li>
                      )}
                      {myNotifs.slice(0, 20).map((n) => (
                        <li key={n.id}>
                          <button
                            onClick={() => {
                              setNotifOpen(false);
                              abrirAviso(n);
                            }}
                            className={`flex w-full gap-3 px-4 py-3 text-left transition hover:bg-secondary/60 ${
                              n.read ? "opacity-70" : ""
                            }`}
                          >
                            <div
                              className="mt-1 h-2 w-2 shrink-0 rounded-full"
                              style={{
                                background:
                                  n.type === "prazo"
                                    ? "oklch(0.58 0.22 25)"
                                    : n.type === "mencao"
                                    ? "oklch(0.6 0.2 330)"
                                    : n.type === "concluida"
                                    ? "oklch(0.62 0.16 155)"
                                    : "oklch(0.52 0.22 275)",
                              }}
                            />
                            <div className="flex-1">
                              <div className="flex items-center gap-2 text-sm font-medium">
                                {tituloDoAviso(n, users)}
                                {!n.read && (
                                  <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-primary">
                                    novo
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-xs text-muted-foreground">{n.desc}</div>
                              <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                                {formatRelative(n.at)}
                              </div>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>
            <PlacarDoTopo />
          </div>
        </header>
        <main className="min-w-0 flex-1 p-3 pb-24 sm:p-4 md:p-6 lg:pb-4">
          {/* Entrada do conteúdo a cada troca de rota. Sem animação de saída de
              propósito: esperar a página velha sair antes de mostrar a nova
              soma latência a cada clique do menu, e navegação precisa parecer
              instantânea. A chave remonta e reexecuta o `initial`. */}
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            {children}
          </motion.div>
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex items-end justify-around border-t border-border bg-card/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-8px_20px_-12px_rgba(0,0,0,0.35)] backdrop-blur lg:hidden"
        aria-label="Navegação inferior"
      >
        {(() => {
          const inboxActive = pathname === "/inbox";
          const myActive = pathname === "/minhas-tarefas";
          const homeActive = pathname === "/";
          const myCount = tasks.filter(
            (t) => t.assigneeId === currentUser.id && t.status !== "concluida",
          ).length;
          const tabBase =
            "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium transition";
          const activeCls = "text-primary";
          const idleCls = "text-muted-foreground hover:text-foreground";
          return (
            <>
              <Link to="/" className={`${tabBase} ${homeActive ? activeCls : idleCls}`}>
                <Home className="h-5 w-5" />
                <span>Início</span>
              </Link>
              <Link
                to="/minhas-tarefas"
                className={`${tabBase} relative ${myActive ? activeCls : idleCls}`}
              >
                <div className="relative">
                  <CheckSquare className="h-5 w-5" />
                  {myCount > 0 && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                      {myCount}
                    </span>
                  )}
                </div>
                <span>Tarefas</span>
              </Link>
              {/* Espelho do botão da barra lateral: mesmo rótulo, mesmo destino. */}
              <button
                type="button"
                onClick={() => navigate({ to: "/criar-tarefa" })}
                aria-label="Criar tarefa"
                className="-mt-6 flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background transition hover:brightness-110 active:scale-95"
              >
                <Plus className="h-6 w-6" />
              </button>
              <Link
                to="/inbox"
                className={`${tabBase} relative ${inboxActive ? activeCls : idleCls}`}
              >
                <div className="relative">
                  <Inbox className="h-5 w-5" />
                  {unread > 0 && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-destructive-foreground">
                      {unread}
                    </span>
                  )}
                </div>
                <span>Inbox</span>
              </Link>
              <button
                type="button"
                data-rooms-quick-toggle
                onClick={() => setRoomsQuickOpen((v) => !v)}
                aria-label="Salas online"
                className={`${tabBase} relative ${roomsQuickOpen ? activeCls : idleCls}`}
              >
                <div className="relative">
                  <Headphones className="h-5 w-5" />
                  {totalOnline > 0 && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-white">
                      {totalOnline}
                    </span>
                  )}
                </div>
                <span>Salas</span>
              </button>
            </>
          );
        })()}
      </nav>

      {/* Mobile rooms quick panel */}
      {roomsQuickOpen && (
        <div
          data-rooms-quick-panel
          className="fixed inset-x-2 bottom-24 z-50 mx-auto max-w-md rounded-xl border border-border bg-card p-3 shadow-2xl lg:hidden"
        >
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Headphones className="h-3.5 w-3.5 text-emerald-500" />
              Salas Online
              {totalOnline > 0 && (
                <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-500">
                  {totalOnline} online
                </span>
              )}
            </div>
            <button
              onClick={() => setRoomsQuickOpen(false)}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted"
              aria-label="Fechar salas"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
            {DEPARTMENT_ROOMS.map((r) => {
              const parts = presence[r.name] ?? [];
              const isFree = parts.length === 0;
              const isDiretoria = r.name === "diretoria";
              return (
                <li key={r.name}>
                  <button
                    onClick={() => {
                      setRoomsQuickOpen(false);
                      navigate({ to: "/salas/$roomName", params: { roomName: r.name } });
                    }}
                    className={`flex w-full flex-col gap-1 rounded-md border px-2 py-2 text-left text-xs transition ${
                      isDiretoria
                        ? "border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/15"
                        : "border-transparent hover:bg-secondary"
                    }`}
                  >
                    <div className="flex w-full items-center gap-2">
                      {isDiretoria ? (
                        <Lock className="h-3 w-3 shrink-0 text-amber-500" />
                      ) : (
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            isFree ? "bg-emerald-400" : "bg-amber-400"
                          }`}
                        />
                      )}
                      <span className="flex-1 truncate font-medium">
                        {r.label}
                        {isDiretoria && (
                          <span className="ml-1.5 rounded-full bg-amber-500/20 px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                            Restrita
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {parts.length === 0 ? "Livre" : `Ocupada · ${parts.length}`}
                      </span>
                    </div>
                    {parts.length > 0 && (
                      <div className="flex flex-wrap gap-1 pl-5">
                        {parts.slice(0, 6).map((p) => (
                          <span
                            key={p.identity}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            {p.name || p.identity}
                          </span>
                        ))}
                        {parts.length > 6 && (
                          <span className="text-[10px] text-muted-foreground">
                            +{parts.length - 6}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Chat, avisos, chamadas, paleta, menu e janela da tarefa: montados uma
          vez na raiz, em `GlobaisDoApp`, e não a cada página — ver lá. */}
      {/* O respiro do topo sai da própria --titlebar-h: a barra de título é
          fixed com z-index acima deste modal, então sem isso o card desliza por
          baixo dela. E o card ganha teto de altura com rolagem interna, em vez
          de crescer até encostar na barra. */}
      {/* Clique fora, Esc e o X pedem para fechar pela grade, que confere se
          há linha preenchida antes — ver `handleEscape` em InlineTaskCreator.
          O clique só conta se começou E terminou no fundo: selecionar texto
          numa célula e soltar o mouse fora não fecha nada. */}
      {gridOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/60 px-2 pb-6 backdrop-blur-sm sm:px-4"
          style={{ paddingTop: "calc(var(--titlebar-h) + 1.5rem)" }}
          onMouseDown={(e) => {
            cliqueNoFundoRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (cliqueNoFundoRef.current && e.target === e.currentTarget) pedirFecharGrade();
            cliqueNoFundoRef.current = false;
          }}
        >
          <TravaScroll />
          {/* A tabela tem uma coluna por campo: ganha a largura que precisa. */}
          <div
            className="flex w-full max-w-360 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
            style={{ maxHeight: "calc(100vh - var(--titlebar-h) - 3.5rem)" }}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border bg-secondary/60 px-3 py-2 sm:px-4 sm:py-2.5">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                <div className="text-sm font-semibold">Criar tarefas em grade</div>
                {/* Lê de ATALHOS_GRADE: este texto dizia o oposto do que o
                    código faz e do que o rodapé do painel mostrava. */}
                <span className="hidden items-center gap-1 text-[11px] text-muted-foreground sm:inline-flex">
                  {ATALHOS_GRADE.map((a) => (
                    <span key={a.tecla} className="inline-flex items-center gap-1">
                      <kbd className="rounded border border-border bg-background px-1 font-mono text-foreground">
                        {a.tecla}
                      </kbd>
                      {a.acao}
                    </span>
                  ))}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={pedirFecharGrade}
                  className="rounded p-1 text-muted-foreground hover:bg-muted"
                  title="Fechar"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 sm:p-4">
              <InlineTaskCreator aoFechar={() => setGridOpen(false)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}