import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Camera,
  CheckCircle2,
  Crown,
  History,
  ImagePlus,
  LogOut,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { confirmar } from "@/components/confirm-dialog";
import { TravaScroll } from "@/components/trava-scroll";
import { UserAvatar } from "@/components/user-avatar";
import { useChat } from "@/lib/chat-store";
import { useFluxo } from "@/lib/fluxo-store";
import { reduzirFoto } from "@/lib/foto-reduzida";
import { primeiroNome } from "@/integrations/iam/types";
import {
  MAX_MEMBROS_DO_GRUPO,
  MAX_NOME_DO_GRUPO,
  chaveDoGrupo,
  idDoGrupo,
  resumoDosMembros,
  type GrupoNaLista,
} from "@/lib/conversa-do-chat";

/*
 * Grupos do chat (08/12/2026) — a parte da tela: o modal de criar e de editar,
 * a "cara" do grupo, o resumo dos membros e o menu do cabeçalho da conversa.
 *
 * Decisões do usuário: quem cria é o administrador (foto, nome, membros, a
 * opção do histórico e apagar); qualquer membro sai; nada do grupo se apaga
 * de verdade. As regras valem no servidor (`chat-grupos.functions.ts`); aqui
 * a tela só esconde o que a pessoa não pode.
 */

/** A foto do grupo, ou o ícone de pessoas quando não há foto. */
export function AvatarDoGrupo({
  grupo,
  size = 40,
}: {
  grupo?: Pick<GrupoNaLista, "nome" | "fotoUrl">;
  size?: number;
}) {
  if (grupo?.fotoUrl) {
    return (
      <img
        src={grupo.fotoUrl}
        alt={grupo.nome}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      title={grupo?.nome}
      className="grid shrink-0 place-items-center rounded-full bg-primary/15 text-primary"
      style={{ width: size, height: size }}
    >
      <Users style={{ width: size * 0.48, height: size * 0.48 }} />
    </span>
  );
}

/** "Você, Ana, Bruno +3" — quem está no grupo, eu primeiro. Ver `resumoDosMembros`. */
export function ResumoDosMembros({
  grupo,
  max = 3,
}: {
  grupo: GrupoNaLista | undefined;
  max?: number;
}) {
  const { currentUser, users } = useFluxo();
  const nomeDe = (id: string) => primeiroNome(users.find((u) => u.id === id)?.name ?? "Alguém");
  return <>{resumoDosMembros(grupo, currentUser.id, nomeDe, max)}</>;
}

/**
 * O menu do cabeçalho da conversa do grupo: os membros (ou "Editar grupo",
 * para o administrador) e "Sair do grupo". No grupo, fica no lugar das ações
 * de pessoa (chamar atenção, trator, emoji gigante), que não fazem sentido ali.
 */
export function MenuDoGrupo({
  peerId,
  claro = false,
  aoSair,
}: {
  peerId: string;
  /** Cabeçalho claro (a página /chat); o padrão é o escuro do dock. */
  claro?: boolean;
  /** Chamado depois de sair: quem desenha a conversa a fecha. */
  aoSair?: () => void;
}) {
  const { grupoDe, recarregarConversas } = useChat();
  const grupo = grupoDe(peerId);
  const [aberto, setAberto] = useState(false);
  const [modal, setModal] = useState(false);
  if (!grupo) return null;

  const sair = async () => {
    setAberto(false);
    const ok = await confirmar({
      titulo: `Sair do grupo "${grupo.nome}"?`,
      descricao: grupo.admin
        ? "Você é o administrador. Se sair, o membro mais antigo passa a administrar o grupo."
        : "Você deixa de receber as mensagens do grupo. Para voltar, o administrador precisa adicionar você de novo.",
      confirmar: "Sair do grupo",
      perigo: true,
    });
    if (!ok) return;
    try {
      const { sairDoGrupo } = await import("@/lib/chat-grupos.functions");
      await sairDoGrupo({ data: { grupoId: idDoGrupo(peerId) } });
      recarregarConversas();
      aoSair?.();
      toast.success(`Você saiu do grupo "${grupo.nome}".`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível sair do grupo.");
    }
  };

  const item =
    "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition hover:bg-secondary";
  return (
    <>
      <Popover open={aberto} onOpenChange={setAberto}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title="Opções do grupo"
            aria-label="Opções do grupo"
            className={`rounded p-1 transition ${
              claro
                ? "text-muted-foreground hover:bg-secondary hover:text-foreground"
                : "opacity-70 hover:bg-white/10 hover:opacity-100"
            }`}
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="z-[460] w-56 rounded-xl p-1">
          <button
            type="button"
            className={item}
            onClick={() => {
              setAberto(false);
              setModal(true);
            }}
          >
            {grupo.admin ? <Pencil className="h-4 w-4" /> : <Users className="h-4 w-4" />}
            {grupo.admin ? "Editar grupo" : `Membros (${grupo.membros.length})`}
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            className={`${item} text-destructive hover:bg-destructive/10`}
            onClick={() => void sair()}
          >
            <LogOut className="h-4 w-4" />
            Sair do grupo
          </button>
        </PopoverContent>
      </Popover>
      {modal && <ModalDoGrupo grupo={grupo} aoFechar={() => setModal(false)} aoApagar={aoSair} />}
    </>
  );
}

/** O botão "Novo grupo" e o modal que ele abre. Ao criar, devolve a chave da conversa. */
export function BotaoNovoGrupo({
  aoCriar,
  className = "",
  compacto = false,
}: {
  aoCriar: (peerId: string) => void;
  className?: string;
  /** Só o ícone (o painel estreito do dock). */
  compacto?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        title="Novo grupo"
        aria-label="Novo grupo"
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-background text-xs font-semibold text-foreground transition hover:border-primary/50 hover:bg-secondary ${
          compacto ? "p-1.5" : "px-3 py-1.5"
        } ${className}`}
      >
        <span className="relative">
          <Users className="h-4 w-4" />
          <Plus className="absolute -bottom-1 -right-1.5 h-2.5 w-2.5 rounded-full bg-background" />
        </span>
        {!compacto && "Novo grupo"}
      </button>
      {aberto && <ModalDoGrupo aoFechar={() => setAberto(false)} aoCriar={aoCriar} />}
    </>
  );
}

type Foto = { name: string; type: string; dataUrl: string };

/**
 * O modal do grupo — o mesmo para criar e para editar. Sem `grupo`, cria; com
 * `grupo`, edita (o administrador) ou só mostra os membros (os outros).
 *
 * O desenho dos membros é o do modal "Novo projeto" (busca, fichas e lista).
 * Na edição, a lista começa com os membros de hoje; o que se marcar ou
 * desmarcar vira "adicionar" e "remover" ao salvar.
 */
export function ModalDoGrupo({
  grupo,
  aoFechar,
  aoCriar,
  aoApagar,
}: {
  grupo?: GrupoNaLista;
  aoFechar: () => void;
  aoCriar?: (peerId: string) => void;
  /** Depois de apagar: quem desenha a conversa a fecha. */
  aoApagar?: () => void;
}) {
  const { currentUser, users } = useFluxo();
  const { recarregarConversas } = useChat();
  const criando = !grupo;
  const podeEditar = criando || !!grupo?.admin;

  const originais = useMemo(
    () => (grupo?.membros ?? []).map((m) => m.id).filter((id) => id !== currentUser.id),
    [grupo, currentUser.id],
  );
  const admins = useMemo(
    () => new Set((grupo?.membros ?? []).filter((m) => m.admin).map((m) => m.id)),
    [grupo],
  );
  const [nome, setNome] = useState(grupo?.nome ?? "");
  const [membros, setMembros] = useState<string[]>(originais);
  const [historicoAberto, setHistoricoAberto] = useState(grupo?.historicoAberto ?? false);
  const [fotoNova, setFotoNova] = useState<Foto | null>(null);
  const [fotoTirada, setFotoTirada] = useState(false);
  const [busca, setBusca] = useState("");
  const [salvando, setSalvando] = useState(false);
  const nomeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (podeEditar) nomeRef.current?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") aoFechar();
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [aoFechar, podeEditar]);

  const fotoUrl = fotoNova?.dataUrl ?? (fotoTirada ? null : (grupo?.fotoUrl ?? null));
  const porId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const candidatos = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return users
      .filter((u) => u.id !== currentUser.id)
      .filter((u) => (q ? u.name.toLowerCase().includes(q) : true))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users, currentUser.id, busca]);

  const adicionar = membros.filter((id) => !originais.includes(id));
  const remover = originais.filter((id) => !membros.includes(id));
  const nomeLimpo = nome.replace(/\s+/g, " ").trim();
  const mudou =
    criando ||
    nomeLimpo !== grupo?.nome ||
    historicoAberto !== grupo?.historicoAberto ||
    !!fotoNova ||
    fotoTirada ||
    adicionar.length > 0 ||
    remover.length > 0;
  const cheio = membros.length + 1 > MAX_MEMBROS_DO_GRUPO;
  const podeSalvar = podeEditar && nomeLimpo.length > 0 && !cheio && mudou && !salvando;

  const alternar = (id: string) =>
    setMembros((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));

  /** Sobe a foto nova como anexo do grupo e devolve o id dele. */
  const subirFoto = async (grupoId: string, foto: Foto): Promise<string> => {
    const { enviarAnexo } = await import("@/lib/anexo.functions");
    const g = await enviarAnexo({
      data: {
        donoTipo: "grupo",
        donoId: grupoId,
        nome: foto.name,
        tipoMime: foto.type,
        conteudo: foto.dataUrl,
      },
    });
    return g.id;
  };

  const salvar = async () => {
    if (!podeSalvar) return;
    setSalvando(true);
    try {
      const api = await import("@/lib/chat-grupos.functions");
      if (criando) {
        const { id } = await api.criarGrupo({
          data: { nome: nomeLimpo, membros, historicoAberto },
        });
        // A foto é um anexo do grupo: só depois de o grupo existir.
        if (fotoNova) {
          try {
            const anexoId = await subirFoto(id, fotoNova);
            await api.editarGrupo({ data: { grupoId: id, foto: { anexoId } } });
          } catch {
            toast.error("O grupo foi criado, mas a foto não subiu. Tente pelo Editar grupo.");
          }
        }
        recarregarConversas();
        aoCriar?.(chaveDoGrupo(id));
        aoFechar();
        return;
      }
      const grupoId = grupo!.id;
      const foto = fotoNova
        ? { anexoId: await subirFoto(grupoId, fotoNova) }
        : fotoTirada
          ? { anexoId: null }
          : undefined;
      await api.editarGrupo({
        data: {
          grupoId,
          nome: nomeLimpo !== grupo!.nome ? nomeLimpo : undefined,
          foto,
          historicoAberto: historicoAberto !== grupo!.historicoAberto ? historicoAberto : undefined,
          adicionar,
          remover,
        },
      });
      recarregarConversas();
      toast.success("Grupo atualizado.");
      aoFechar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar o grupo.");
    } finally {
      setSalvando(false);
    }
  };

  const apagar = async () => {
    if (!grupo) return;
    const ok = await confirmar({
      titulo: `Apagar o grupo "${grupo.nome}"?`,
      descricao:
        "O grupo some da lista de todos os membros e ninguém mais escreve nele. As mensagens e os arquivos continuam guardados.",
      confirmar: "Apagar grupo",
      perigo: true,
    });
    if (!ok) return;
    setSalvando(true);
    try {
      const { apagarGrupo } = await import("@/lib/chat-grupos.functions");
      await apagarGrupo({ data: { grupoId: grupo.id } });
      recarregarConversas();
      toast.success(`O grupo "${grupo.nome}" foi apagado.`);
      aoFechar();
      aoApagar?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível apagar o grupo.");
    } finally {
      setSalvando(false);
    }
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[400] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={aoFechar}
    >
      <TravaScroll />
      <div
        role="dialog"
        aria-label={criando ? "Novo grupo" : podeEditar ? "Editar grupo" : "Membros do grupo"}
        className="flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl"
        style={{ maxHeight: "calc(100vh - var(--titlebar-h, 0px) - 2rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho: a foto ao lado do nome, como no "Novo projeto". */}
        <div className="flex shrink-0 items-start gap-4 border-b border-border px-5 py-4">
          <EscolherFotoDoGrupo
            url={fotoUrl}
            podeEditar={podeEditar}
            aoEscolher={(f) => {
              setFotoNova(f);
              setFotoTirada(false);
            }}
            aoRemover={() => {
              setFotoNova(null);
              setFotoTirada(true);
            }}
          />
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Users className="h-3 w-3" />
              {criando ? "Novo grupo" : podeEditar ? "Editar grupo" : "Grupo"}
            </div>
            {podeEditar ? (
              <input
                ref={nomeRef}
                value={nome}
                maxLength={MAX_NOME_DO_GRUPO}
                onChange={(e) => setNome(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void salvar();
                  }
                }}
                placeholder="Nome do grupo"
                aria-label="Nome do grupo"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-lg font-semibold tracking-tight outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            ) : (
              <div className="truncate text-lg font-semibold">{grupo?.nome}</div>
            )}
            <div className="mt-1 text-[11px] text-muted-foreground">
              {membros.length + 1} de até {MAX_MEMBROS_DO_GRUPO} pessoas, contando você
            </div>
          </div>
          <button
            type="button"
            onClick={aoFechar}
            aria-label="Fechar"
            className="rounded-md border border-border bg-card p-1.5 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 gap-4 overflow-y-auto px-5 py-4">
          {/* Membros */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Membros{membros.length ? ` · ${membros.length} além de você` : ""}
            </div>
            <div className="rounded-md border border-border bg-background">
              <div className="border-b border-border p-2">
                {podeEditar && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                    <input
                      value={busca}
                      onChange={(e) => setBusca(e.target.value)}
                      placeholder="Buscar pessoa…"
                      className="w-full rounded-md bg-secondary/40 py-1.5 pl-7 pr-2 text-xs outline-none focus:bg-secondary"
                    />
                  </div>
                )}
                <div className={`flex flex-wrap gap-1 ${podeEditar ? "mt-2" : ""}`}>
                  <FichaDePessoa
                    nome={currentUser.name}
                    iniciais={currentUser.avatar}
                    eu
                    admin={criando || admins.has(currentUser.id)}
                  />
                  {membros.map((id) => {
                    const u = porId.get(id);
                    return (
                      <FichaDePessoa
                        key={id}
                        nome={u?.name ?? "Alguém"}
                        iniciais={u?.avatar ?? "?"}
                        admin={admins.has(id)}
                        aoTirar={podeEditar ? () => alternar(id) : undefined}
                      />
                    );
                  })}
                </div>
              </div>
              {podeEditar && (
                <div className="max-h-48 overflow-y-auto p-1">
                  {candidatos.length === 0 && (
                    <div className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                      Nenhuma pessoa encontrada.
                    </div>
                  )}
                  {candidatos.map((u) => {
                    const on = membros.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => alternar(u.id)}
                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                          on ? "bg-primary/10 text-foreground" : "hover:bg-secondary"
                        }`}
                      >
                        <UserAvatar
                          nome={u.name}
                          iniciais={u.avatar}
                          className="h-6 w-6 shrink-0 text-[10px]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{u.name}</div>
                          <div className="truncate text-[10px] text-muted-foreground">
                            {u.jobTitle}
                          </div>
                        </div>
                        {on ? (
                          <CheckCircle2 className="h-4 w-4 text-primary" />
                        ) : (
                          <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {cheio && (
              <div className="mt-1 text-[11px] text-destructive">
                O grupo pode ter no máximo {MAX_MEMBROS_DO_GRUPO} pessoas, contando você.
              </div>
            )}
          </div>

          {/* Histórico para quem entra depois — escolha do administrador. */}
          <label
            className={`flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 ${
              podeEditar ? "cursor-pointer hover:bg-secondary/40" : "opacity-80"
            }`}
          >
            <History className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Novos membros veem o histórico</span>
              <span className="block text-[11px] leading-snug text-muted-foreground">
                {historicoAberto
                  ? "Quem entrar no grupo depois lê as mensagens de antes."
                  : "Quem entrar no grupo depois vê só as mensagens a partir da entrada."}
              </span>
            </span>
            <input
              type="checkbox"
              checked={historicoAberto}
              disabled={!podeEditar}
              onChange={(e) => setHistoricoAberto(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[var(--primary)]"
            />
          </label>
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-border bg-secondary/40 px-5 py-3">
          {grupo?.admin && (
            <button
              type="button"
              onClick={() => void apagar()}
              disabled={salvando}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-destructive transition hover:bg-destructive/10 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Apagar grupo
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={aoFechar}
              className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              {podeEditar ? "Cancelar" : "Fechar"}
            </button>
            {podeEditar && (
              <button
                type="button"
                onClick={() => void salvar()}
                disabled={!podeSalvar}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {salvando ? "Salvando…" : criando ? "Criar grupo" : "Salvar"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Uma pessoa nas fichas do modal: eu (sem X), o admin (coroa), os outros (X para tirar). */
function FichaDePessoa({
  nome,
  iniciais,
  eu = false,
  admin = false,
  aoTirar,
}: {
  nome: string;
  iniciais: string;
  eu?: boolean;
  admin?: boolean;
  aoTirar?: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 py-0.5 pl-1 pr-2 text-[11px] text-primary">
      <UserAvatar nome={nome} iniciais={iniciais} className="h-4 w-4 shrink-0 text-[9px]" />
      {eu ? "Você" : primeiroNome(nome)}
      {admin && (
        <span title="Administrador do grupo" className="inline-flex">
          <Crown className="h-3 w-3" aria-label="Administrador" />
        </span>
      )}
      {aoTirar && (
        <button
          type="button"
          onClick={aoTirar}
          title={`Tirar ${primeiroNome(nome)} do grupo`}
          className="ml-0.5 opacity-60 hover:opacity-100"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

/**
 * A foto do grupo, com trocar e tirar — o mesmo jeito da foto do projeto. A
 * imagem é reduzida antes de subir (ver `reduzirFoto`): vira miniatura na
 * lista de conversas de todo mundo.
 */
function EscolherFotoDoGrupo({
  url,
  podeEditar,
  aoEscolher,
  aoRemover,
}: {
  url: string | null;
  podeEditar: boolean;
  aoEscolher: (foto: Foto) => void;
  aoRemover: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [lendo, setLendo] = useState(false);
  const escolher = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setLendo(true);
    try {
      aoEscolher(await reduzirFoto(arquivo));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLendo(false);
    }
  };
  return (
    <div className="group relative h-20 w-20 shrink-0">
      <button
        type="button"
        disabled={!podeEditar || lendo}
        onClick={() => inputRef.current?.click()}
        title={
          podeEditar
            ? url
              ? "Trocar a foto do grupo"
              : "Adicionar uma foto (opcional)"
            : undefined
        }
        aria-label={url ? "Trocar a foto do grupo" : "Adicionar uma foto ao grupo"}
        className={`flex h-full w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-full transition disabled:cursor-default ${
          url ? "" : "border-2 border-dashed border-primary/50 bg-primary/10 text-primary"
        }`}
      >
        {url ? (
          <img src={url} alt="Foto do grupo" className="h-full w-full object-cover" />
        ) : (
          <>
            <ImagePlus className="h-5 w-5" />
            {podeEditar && (
              <span className="px-1 text-center text-[9px] font-semibold leading-tight">
                Foto (opcional)
              </span>
            )}
          </>
        )}
        {podeEditar && (
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/55 opacity-0 transition group-hover:opacity-100">
            <Camera className="h-5 w-5 text-white" />
          </span>
        )}
      </button>
      {podeEditar && url && (
        <button
          type="button"
          onClick={aoRemover}
          title="Tirar a foto"
          aria-label="Tirar a foto do grupo"
          className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground opacity-0 shadow transition hover:text-destructive group-hover:opacity-100"
        >
          <X className="h-3 w-3" />
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void escolher(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
