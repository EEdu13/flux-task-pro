import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type {
  ActivityKind,
  Attachment,
  ChecklistItem,
  CompletionEntry,
  MeetingMinute,
  MinuteTopic,
  Meta,
  Notification,
  PackTemplate,
  Project,
  Role,
  Status,
  Task,
  User,
} from "./fluxo-types";
import { priorityMultiplier } from "./fluxo-types";
import { mesclarAtas } from "./atas-cache";
import { createRoomCall } from "./livekit-token.functions";
import { iamLogout, iamMe } from "@/integrations/iam/auth.functions";
// Só a regra de iniciais, que é string pura e roda no navegador. Reescrevê-la
// aqui para preservar a independência declarada acima faria o mesmo avatar sair
// com iniciais diferentes dependendo da tela.
import { iniciaisDoNome } from "@/integrations/iam/types";
import type { PessoaDoQuadro } from "@/lib/perfil.functions";
import type { ProjetoDoBanco } from "@/lib/projetos.functions";
import { toast } from "sonner";
import { empilharDesfazer } from "@/lib/undo-stack";
import { semAcento } from "@/lib/texto-busca";
import { venceEm } from "@/lib/prazo";
import { RECORRENCIA_DO_PACK, proximaOcorrencia, quandoVoltaNoPack } from "./recorrencia";
import { avisarFimDaSerie, ehUltimaPeloLimite, temOcorrenciaDepois } from "./fim-da-serie";
import { podeMexerNoConteudo } from "./permissoes";
import { rotuloDoVencimento } from "./selos-da-recorrencia";
import type { TarefaDoBanco } from "./tarefas.functions";
import {
  avisarHistoricoMudou,
  EVENTO_HISTORICO,
  type DetalheDoHistorico,
} from "./historico-eventos";

/**
 * A próxima ocorrência que o servidor criou ao concluir e que já nasceu
 * (08/12/2026): `enviarTarefa` avisa, e a store a põe no quadro. Ver
 * `salvarTarefa`.
 */
const EVENTO_OCORRENCIA_NASCEU = "fluxo:ocorrencia-nasceu";

/**
 * O mínimo que o store precisa saber de alguém vindo da IAM. Declarado aqui de
 * propósito, para o store não depender da pasta de integração — se um dia a
 * identidade vier de outra fonte, só o adaptador muda.
 */
export interface IamUsuarioBasico {
  id: number | string;
  nome: string;
  role: Role;
  avatar: string;
  papeis: string[];
  email?: string | null;
  telefone?: string | null;
  /** Cargo real (FUNCAO na tabela de colaboradores). */
  funcao?: string | null;
  /** Id de setor já normalizado. */
  setorId?: string | null;
  /**
   * Nome do supervisor. Guardamos o NOME, não o id, porque essa pessoa pode
   * ainda não ter logado — o vínculo é resolvido quando ela aparecer.
   */
  supervisorNome?: string | null;
}

function taskHasProof(t: Task): boolean {
  if ((t.attachments?.length ?? 0) > 0) return true;
  if (t.comments.some((c) => (c.attachments?.length ?? 0) > 0)) return true;
  /* Os anexos só chegam quando a tarefa é aberta. Até lá, vale o que a
     listagem disse (`hasProof`): sem isto, concluir pelo quadro era barrado
     mesmo com o comprovante enviado. Aberta, a lista em memória está completa
     e manda — inclusive quando o comprovante acabou de ser removido. */
  return !t.satellitesLoaded && !!t.hasProof;
}

/** Tira este anexo e não sobra nenhum comprovante na tarefa? */
function removeriaOComprovante(t: Task, anexoId: string): boolean {
  if (!t.requireProof) return false;
  if ((t.attachments ?? []).some((a) => a.id !== anexoId)) return false;
  return !t.comments.some((c) => (c.attachments?.length ?? 0) > 0);
}

/**
 * Acerta o "quando concluiu" numa troca de situação, como o servidor faz com
 * `concluida_em`: nasce no clique que conclui e some quando a tarefa volta
 * atrás, levando junto a data de finalização informada. É com isto que o pack
 * sabe, sem esperar a sincronização, o que já foi feito hoje.
 */
function comConclusao(situacaoAnterior: Status | undefined, t: Task): Task {
  if (t.status !== "concluida") return { ...t, completedAt: null, actualCompletionDate: null };
  // Já estava concluída: o clique que vale é o de antes.
  if (situacaoAnterior === "concluida" && t.completedAt) return t;
  return { ...t, completedAt: new Date().toISOString() };
}

function blockIfMissingProof(t: Task, targetStatus: Status): boolean {
  if (targetStatus !== "concluida") return false;
  if (!t.requireProof) return false;
  if (taskHasProof(t)) return false;
  toast.error("Essa tarefa exige comprovante", {
    description: "Anexe um arquivo antes de concluir (ex: recibo, print, PDF).",
  });
  return true;
}

interface TaskDialogState {
  open: boolean;
  editingId?: string;
  initialStatus?: Status;
  initialDueDate?: string;
}

interface Store {
  users: User[];
  tasks: Task[];
  notifications: Notification[];
  metas: Meta[];
  completions: CompletionEntry[];
  projects: Project[];
  packTemplates: PackTemplate[];
  currentUserId: string;
  isAuthenticated: boolean;
  /**
   * A janela recarregou com uma sessão aberta e está conferindo se ela ainda
   * vale. Enquanto for `true`, `isAuthenticated: false` não quer dizer "fora".
   */
  restaurandoSessao: boolean;
  login: (userId: string) => void;
  /**
   * Entra com uma identidade vinda da IAM Larsil, criando ou atualizando a
   * pessoa na lista local. É assim que o sistema vai sendo populado: quem nunca
   * logou simplesmente ainda não existe aqui.
   */
  loginFromIam: (u: IamUsuarioBasico) => void;
  logout: () => void;
  setCurrentUserId: (id: string) => void;
  currentUser: User;
  // task crud
  /**
   * `checklist` é opcional na criação: dá para nascer com os passos já
   * montados. Antes era obrigatoriamente vazio, e a pessoa tinha que criar,
   * salvar, reabrir e só então adicionar os itens.
   *
   * Devolve o id da tarefa nova — o "Editar" do aviso do Clonar abre por ele.
   * `origem` é a frase da linha "criada" no histórico (no lugar de "criou esta
   * tarefa"), como a ata e o modelo de pack já faziam por fora daqui.
   */
  createTask: (
    t: Omit<Task, "id" | "createdAt" | "order" | "comments" | "checklist" | "activity"> & {
      checklist?: ChecklistItem[];
    },
    opcoes?: { origem?: string },
  ) => string;
  updateTask: (id: string, patch: Partial<Task>) => void;
  /** `serie` só na recorrente: a resposta do "só esta ou a série toda?" (`excluir-tarefa.tsx`). */
  deleteTask: (id: string, opcoes?: { serie?: "esta" | "todas" }) => void;
  moveTask: (id: string, status: Status, targetIndex?: number) => void;
  reorderTasks: (orderedIds: string[]) => void;
  // task details
  addComment: (taskId: string, text: string, attachments?: Attachment[]) => void;
  addChecklistItem: (taskId: string, text: string) => void;
  toggleChecklistItem: (taskId: string, itemId: string) => void;
  removeChecklistItem: (taskId: string, itemId: string) => void;
  addTaskAttachments: (taskId: string, atts: Attachment[]) => void;
  removeTaskAttachment: (taskId: string, attId: string) => void;
  // users crud
  createUser: (u: Omit<User, "id" | "score" | "streak">) => void;
  updateUser: (id: string, patch: Partial<User>) => void;
  deleteUser: (id: string) => void;
  updateCurrentUser: (patch: Partial<User>) => void;
  /** Rebusca o quadro de pessoas. Ver o uso em `fluxo-layout`. */
  recarregarPessoas: () => Promise<void>;
  /** Relê os projetos — ver o uso no layout, ao chegar um aviso de projeto. */
  recarregarProjetos: () => Promise<void>;
  /** Só a sineta: o que a sincronização lê quando a janela está oculta. */
  sincronizarAvisos: () => Promise<void>;
  /** Relê do servidor o que outra pessoa pode ter mudado. Ver a implementação. */
  sincronizar: () => Promise<void>;
  // metas
  upsertMeta: (m: Omit<Meta, "id">) => void;
  removeMeta: (id: string) => void;
  // notifications
  markNotifRead: (id: string) => void;
  markAllNotifsRead: () => void;
  // room calls
  callUserToRoom: (targetUserId: string, roomName: string, roomLabel: string) => void;
  callCounts: Record<string, Record<string, Record<string, number>>>;
  topContactsForRoom: (roomName: string, limit?: number) => User[];
  recentContactIds: string[];
  recentContactUsers: (limit?: number) => User[];
  dismissRoomCall: (notifId: string) => void;
  addMissedCallNotification: (fromUserId: string, roomName: string, roomLabel: string) => void;
  // meeting minutes
  minutes: MeetingMinute[];
  /** Relê as atas autorizadas, inclusive as recuperadas depois do login. */
  recarregarAtas: () => Promise<void>;
  /** Com `id` de uma ata que já existe (o rascunho da reunião), atualiza a mesma. */
  saveMinute: (
    m: Omit<MeetingMinute, "id" | "createdAt" | "createdBy"> & { id?: string },
  ) => MeetingMinute;
  deleteMinute: (id: string) => void;
  /** Reage à tarefa com um emoji; `null` tira a reação. */
  reactToTask: (taskId: string, emoji: string | null) => void;
  /** Escreve um tópico numa ata que já existe (a ata à mão do FUP). */
  addMinuteTopic: (minuteId: string, kind: MinuteTopic["kind"], text: string) => void;
  removeMinuteTopic: (minuteId: string, topicId: string) => void;
  setMinuteMarkdown: (minuteId: string, markdown: string) => void;
  minuteTopicToTask: (minuteId: string, topicId: string) => string | undefined;
  visibleMinutes: () => MeetingMinute[];
  // permissions
  canAssignTo: (targetUserId: string) => boolean;
  visibleUsersForAssign: () => User[];
  // projects
  createProject: (p: Omit<Project, "id" | "createdAt" | "createdBy">) => string;
  updateProject: (id: string, patch: Partial<Project>) => void;
  /**
   * Troca a foto do projeto (ou tira, com `null`). A imagem aparece na hora e
   * sobe em seguida; a antiga sai do Blob depois que a nova estiver gravada.
   */
  setProjectPhoto: (
    id: string,
    foto: { name: string; type: string; dataUrl: string } | null,
  ) => void;
  deleteProject: (id: string) => void;
  addProjectAttachments: (projectId: string, atts: Attachment[]) => void;
  removeProjectAttachment: (projectId: string, attId: string) => void;
  visibleProjects: () => Project[];
  projectTasks: (projectId: string) => Task[];
  // pack templates
  createPackTemplate: (p: Omit<PackTemplate, "id" | "createdAt" | "createdBy">) => string;
  updatePackTemplate: (id: string, patch: Partial<PackTemplate>) => void;
  deletePackTemplate: (id: string) => void;
  applyPackTemplate: (templateId: string, targetUserId: string) => number;
  transferPack: (fromUserId: string, toUserId: string) => number;
  // global task dialog
  taskDialog: TaskDialogState;
  openNewTask: (opts?: { status?: Status; dueDate?: string }) => void;
  openTask: (id: string) => void;
  /** Busca checklist, comentários, anexos e histórico da tarefa, sem abrir o painel. */
  hidratarTarefa: (id: string) => void;
  closeTaskDialog: () => void;
  // quick create modal (spreadsheet-style)
  quickCreate: { open: boolean; status?: Status; dueDate?: string; assigneeId?: string };
  openQuickCreate: (opts?: { status?: Status; dueDate?: string; assigneeId?: string }) => void;
  closeQuickCreate: () => void;
}

const StoreCtx = createContext<Store | null>(null);

/**
 * v3 porque o dado falso saiu.
 *
 * Apagar o seed do código não apaga o que já está no navegador de quem usou o
 * sistema: `fluxo.state.v2` guarda a Carla Mendes, o Bruno Tavares e as nove
 * tarefas inventadas, e o `load()` abaixo mescla o que está salvo por cima dos
 * padrões. Sem trocar a chave, o dado falso continuaria aparecendo em toda
 * máquina que já abriu o Fluxo alguma vez — e sumiria só na sua, que talvez
 * limpasse à mão. Com a chave nova, todo mundo começa vazio no mesmo dia.
 */
const LS_KEY = "fluxo.state.v3";

/**
 * "Esta janela entrou, como esta pessoa" — o que deixa uma recarga voltar para
 * dentro em vez de cair no login.
 *
 * Estar logado não volta do `localStorage` (ver `load`), e isso fazia QUALQUER
 * recarga pedir a senha de novo, com o cookie ainda valendo por horas: F5, o
 * "Try again" da tela de erro, e principalmente o deploy — depois dele o
 * navegador pede pedaços do app que o servidor novo não tem mais, e o roteador
 * recarrega a página sozinho. Em 21/09/2026, duas pessoas entraram de novo às
 * 09:30, com 40s de diferença, sete minutos depois de um push.
 *
 * `sessionStorage` e não `localStorage` porque é exatamente a fronteira que a
 * decisão de `load` pede: sobrevive à recarga, morre com a janela. Quem fecha o
 * app e abre de novo continua vendo o login, e na máquina compartilhada o
 * próximo não entra na conta do anterior. A janela de chamada é outra janela e
 * não herda a marca, mas ela nunca dependeu disto.
 *
 * A marca não é credencial: quem decide é o cookie, conferido na IAM antes de
 * a janela voltar. Ela só diz que vale a pena perguntar, e por quem.
 */
const SESSAO_DA_JANELA = "fluxo:sessao-da-janela";

function lerSessaoDaJanela(): string | null {
  try {
    return window.sessionStorage.getItem(SESSAO_DA_JANELA);
  } catch {
    return null;
  }
}

function marcarSessaoDaJanela(pessoaId: string | null): void {
  try {
    if (pessoaId) window.sessionStorage.setItem(SESSAO_DA_JANELA, pessoaId);
    else window.sessionStorage.removeItem(SESSAO_DA_JANELA);
  } catch {
    /* sem armazenamento: a recarga volta ao login, como era antes */
  }
}

/** Ver o comentário em `currentUser`, mais abaixo. */
const USUARIO_AUSENTE: User = {
  id: "",
  name: "",
  role: "adm",
  jobTitle: "",
  sector: "sem-setor",
  avatar: "",
  score: 0,
  streak: 0,
};

interface Persisted {
  users: User[];
  tasks: Task[];
  notifications: Notification[];
  metas: Meta[];
  completions: CompletionEntry[];
  projects: Project[];
  packTemplates: PackTemplate[];
  currentUserId: string;
  isAuthenticated: boolean;
  callCounts: Record<string, Record<string, Record<string, number>>>;
  // shape: { [callerUserId]: { [roomName]: { [targetUserId]: count } } }
  recentContactsByUser?: Record<string, string[]>;
  minutes?: MeetingMinute[];
}

function load(): Persisted {
  /* Tudo vazio. As pessoas entram pelo `loginFromIam`, com o id numérico da
     IAM; tarefas, metas e conclusões nascem do uso. O que havia aqui antes eram
     nove pessoas que não existem na Larsil, nove tarefas inventadas e um mês de
     conclusões geradas por sorteio — era isso que enchia o ranking do time e o
     gráfico dos últimos 7 dias na tela inicial. */
  const defaults: Persisted = {
    users: [],
    tasks: [],
    notifications: [],
    metas: [],
    completions: [],
    projects: [],
    packTemplates: [],
    currentUserId: "",
    isAuthenticated: false,
    callCounts: {},
    recentContactsByUser: {},
    minutes: [],
  };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    /* Estar logado NÃO volta do `localStorage`.
     *
     * O estado inteiro é serializado ali, e `isAuthenticated: true` voltava
     * junto — então abrir o app entrava direto, sem passar pelo login. Duas
     * coisas erradas nisso.
     *
     * A visível: quem fecha e abre espera a tela de login, e não a última
     * sessão de alguém. Numa máquina compartilhada, o próximo a abrir caía
     * dentro da conta do anterior sem digitar nada.
     *
     * A silenciosa, pior: quem manda de verdade é o cookie httpOnly, que dura
     * o tempo do token da IAM (12h). Passado esse prazo, o navegador continuava
     * dizendo "logado" e o servidor recusando tudo — a tela abria montada e
     * vazia, com os erros só no console.
     *
     * O cookie NÃO é apagado aqui de propósito: a janela de chamada é outra
     * janela do mesmo app, e limpar sessão ao abrir derrubaria a principal.
     *
     * Recarregar a MESMA janela é outra história, e volta para dentro depois de
     * conferir o cookie — ver `SESSAO_DA_JANELA`. */
    return { ...defaults, ...parsed, isAuthenticated: false };
  } catch {
    return defaults;
  }
}

const nowIso = () => new Date().toISOString();
const rid = (prefix = "id") =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * Id do formato novo — o que o banco aceita.
 *
 * Enquanto a migração acontece por blocos, os dois formatos convivem: o que foi
 * criado antes tem `prj-mf3k2a-x9d1` e existe só no navegador; o que nasce
 * agora é UUID e vai para o banco. Toda gravação confere isto antes de chamar o
 * servidor — mandar o id antigo daria erro de formato, e o erro apareceria como
 * um aviso no console, longe de quem clicou.
 */
const ehGuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/**
 * Id novo, no formato em que o banco o devolve: MAIÚSCULAS.
 *
 * O SQL Server entrega `uniqueidentifier` em maiúsculas e o `randomUUID` gera
 * em minúsculas. Enquanto o id nascia minúsculo, a cópia desta tela e a que
 * voltava na sincronização (a cada minuto) eram o mesmo registro com ids
 * diferentes para qualquer `===`. O caso visível: projeto criado e subtarefa
 * adicionada na mesma sessão — a sincronização trazia o `projectId` em
 * maiúsculas, o projeto continuava em minúsculas, e a subtarefa sumia do
 * projeto enquanto seguia em "Minhas tarefas". O mesmo descasamento tirava a
 * marcação do pack e fazia o painel aberto perder a tarefa que editava.
 */
const novoId = () => crypto.randomUUID().toUpperCase();

/**
 * Compara ids sem caixa. Para o que pode ter vindo dos dois lados — o que já
 * estava gravado no navegador antes de `novoId` existir nasceu em minúsculas.
 */
const mesmoId = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Mescla o quadro de pessoas do banco na lista local.
 *
 * Mescla, não substitui. Quem veio do banco entra completo; quem só existe
 * aqui (criado antes da migração, sem id numérico) fica onde está, pelo mesmo
 * motivo das atas: sumir da tela é perder.
 *
 * Vive fora do login porque o login não é a única hora em que o quadro muda —
 * quem entra na empresa depois que você abriu o app precisa aparecer sem você
 * ter que sair e voltar. Ver `recarregarPessoas`.
 */
function mesclarQuadro(s: Persisted, pessoas: PessoaDoQuadro[]): Persisted {
  // Quadro vazio é resposta estranha, não "todo mundo saiu": não limpa a tela.
  if (!pessoas.length) return s;
  // Sem acento e sem espaço repetido: o nome do organograma ("LILIANE ...") e
  // o da IAM nem sempre são grafados igual, e o servidor compara com CI_AI.
  const chaveNome = (n: string) => semAcento(n).replace(/\s+/g, " ");
  const idPorNome = new Map(pessoas.map((p) => [chaveNome(p.nome), p.id]));
  const doBanco: User[] = pessoas.map((p) => {
    const existente = s.users.find((u) => u.id === p.id);
    // Mesma rede de segurança do login: chefe apontando para si trava o
    // passeio por ancestrais em Contatos.
    const chefe = p.supervisorNome ? idPorNome.get(chaveNome(p.supervisorNome)) : undefined;
    return {
      // O que é só do navegador sobrevive porque o espalhamento vem primeiro.
      ...existente,
      id: p.id,
      name: p.nome,
      role: (p.papel ?? "adm") as Role,
      jobTitle: p.funcao ?? existente?.jobTitle ?? "",
      sector: p.setor ?? "sem-setor",
      /* O banco ganha quando tem valor; o que está só aqui sobrevive quando
         ele não tem. Sem esse `??`, quem preencheu contato na tela e ainda
         não passou por um login novo veria o próprio e-mail sumir assim que o
         quadro chegasse. */
      email: p.email ?? existente?.email,
      phone: p.telefone ?? existente?.phone,
      avatar: p.avatar ?? iniciaisDoNome(p.nome),
      supervisorId: chefe && chefe !== p.id ? chefe : existente?.supervisorId,
      supervisorNome: p.supervisorNome ?? undefined,
      score: p.pontuacao,
      streak: p.sequencia,
    };
  });
  /* "Só local" é só quem nunca teve id do banco (anterior à migração, id não
     numérico). Quem TEM id numérico e o banco deixou de mandar saiu do quadro
     — desativado na IAM, o desligado da empresa — e tem de sumir da tela
     também. Antes ele sobrevivia pela cópia guardada no navegador: a Sophia,
     desativada, continuava no painel da equipe (05/11/2026). */
  const soLocais = s.users.filter(
    (u) => !/^\d+$/.test(u.id) && !pessoas.some((p) => p.id === u.id),
  );
  return { ...s, users: [...doBanco, ...soLocais] };
}

/* ————— Gravações de tarefa que falharam —————
 *
 * Isto existe por causa de um prejuízo real, não por precaução: alguém marcou
 * três tarefas como obrigação diária, viu a estrela acender, e no login
 * seguinte o pack estava vazio. A escrita local é otimista — a tela mostra o
 * resultado antes da confirmação — e o `catch` daqui engolia a falha num
 * `console.warn`. Ninguém tinha como saber que o servidor recusou.
 *
 * Guardar a tarefa que falhou é o que permite oferecer "tentar de novo" em vez
 * de só avisar. Guarda a ÚLTIMA versão por id: se a mesma tarefa falhar duas
 * vezes, reenviar a mais nova é o certo.
 *
 * Ressalva: a nova tentativa manda a versão do momento da falha. Se a pessoa
 * editar a tarefa entre a falha e o clique, o reenvio grava o que falhou, não
 * o que está na tela. É pior que reler o estado, e melhor que perder — e
 * reler exigiria acesso ao store aqui dentro, que é função de módulo.
 */
/* ————— Gravações de projeto em fila —————
 *
 * Cada gravação de projeto manda o projeto inteiro, e a primeira decide entre
 * INSERT e UPDATE conferindo se ele já existe. Disparadas soltas, duas
 * gravações seguidas (criar e logo pôr a foto, ou digitar o nome letra a letra)
 * podiam sair juntas, as duas ver "não existe" e a segunda bater na chave
 * primária — ou chegar fora de ordem e gravar o nome velho por cima do novo.
 * Em fila, por projeto, cada uma espera a anterior terminar.
 */
const filasDeProjeto = new Map<string, Promise<unknown>>();

function naFilaDoProjeto(id: string, gravar: () => Promise<unknown>): void {
  const anterior = filasDeProjeto.get(id) ?? Promise.resolve();
  const proxima = anterior
    .then(gravar)
    .catch((e) => console.warn("[fluxo] projeto não gravou:", (e as Error)?.message));
  filasDeProjeto.set(id, proxima);
  void proxima.finally(() => {
    if (filasDeProjeto.get(id) === proxima) filasDeProjeto.delete(id);
  });
}

const gravacoesFalhadas = new Map<string, Task>();
let toastDeFalhaAberto = false;

/**
 * O que precisa sair do aviso quando ele deixa de ser erro (06/11/2026).
 * O sonner, ao atualizar um aviso pelo mesmo `id`, MESCLA as opções novas com
 * as antigas: o "Salvo." herdava a descrição, o motivo e os botões "Tentar
 * novamente"/"Descartar" do erro anterior — e parecia que a tarefa recém-salva
 * tinha falhado. Passar os campos como `undefined` é o que os apaga.
 */
const SEM_RESTO_DO_ERRO = {
  description: undefined,
  action: undefined,
  cancel: undefined,
} as const;

/** Avisos que significam "a lista de tarefas mudou" — ver `sincronizarAvisos`. */
const TIPOS_QUE_MEXEM_NAS_TAREFAS = new Set<string>([
  "atribuida",
  "mencao",
  "concluida",
  "prazo",
  "projeto",
]);

/** Os avisos já vistos pela sineta, para notar o que é novo. Ver `sincronizarAvisos`. */
let avisosConhecidos: Set<string> | null = null;

/** Quando os avisos de prazo foram gerados pela última vez. Ver `sincronizar`. */
let avisosDePrazoGeradosEm = 0;
const AVISOS_DE_PRAZO_A_CADA_MS = 10 * 60_000;

async function tentarNovamente(): Promise<void> {
  const pendentes = [...gravacoesFalhadas.values()];
  gravacoesFalhadas.clear();
  toastDeFalhaAberto = false;
  toast.loading("Salvando de novo…", { id: "gravacao-tarefa", ...SEM_RESTO_DO_ERRO });
  for (const t of pendentes) await gravarTarefa(t);
  if (gravacoesFalhadas.size === 0) {
    toast.success(pendentes.length === 1 ? "Salvo." : `Salvo — ${pendentes.length} alterações.`, {
      id: "gravacao-tarefa",
      duration: 2000,
      ...SEM_RESTO_DO_ERRO,
    });
  }
  // Se ainda houver falha, `avisarFalha` já reabriu o aviso de erro.
}

/**
 * Desiste do que falhou e devolve a tela ao que o banco tem.
 *
 * Existia só o "Tentar novamente", e o aviso não fecha sozinho. Quando a falha
 * se repetia, a pessoa ficava presa: o reenvio falhava, o aviso voltava, e não
 * havia outro jeito de tirá-lo da tela — foi o caso relatado em 24/09/2026,
 * com o aviso de uma tarefa aparecendo sem parar.
 */
function descartarFalhas(): void {
  gravacoesFalhadas.clear();
  toastDeFalhaAberto = false;
  toast.dismiss("gravacao-tarefa");
  // Fora da lista de pendências, a próxima leitura traz a versão do banco.
  window.dispatchEvent(new CustomEvent("fluxo:sincronizar"));
}

/**
 * O motivo que o servidor deu, curto o bastante para caber no aviso.
 *
 * Sem ele, o aviso dizia só que falhou, e o console onde o motivo ficava é o
 * da máquina de quem clicou — não havia como saber, de longe, se era sessão,
 * rede ou dado recusado pelo banco.
 */
function motivoDaFalha(erro: unknown): string {
  const texto = erro instanceof Error ? erro.message : typeof erro === "string" ? erro : "";
  const limpo = texto.replace(/\s+/g, " ").trim();
  return limpo.length > 140 ? `${limpo.slice(0, 140)}…` : limpo;
}

function avisarFalha(t: Task, erro?: unknown): void {
  gravacoesFalhadas.set(t.id.toLowerCase(), t);
  const n = gravacoesFalhadas.size;
  toastDeFalhaAberto = true;
  const motivo = motivoDaFalha(erro);
  toast.error(
    n === 1
      ? `Não foi possível salvar "${t.title.slice(0, 40)}".`
      : `${n} alterações não foram salvas.`,
    {
      id: "gravacao-tarefa",
      // Não some sozinho: perda de trabalho não pode depender de a pessoa
      // estar olhando para a tela no momento certo.
      duration: Infinity,
      /* A segunda frase é a ressalva honesta sobre o próprio botão. Ele reenvia
         a tarefa como ela estava quando falhou — se a pessoa mexeu depois, o
         reenvio grava a versão velha por cima. Dizer isso é melhor do que
         deixar descobrir: quem mudou algo no meio-tempo deve refazer pela
         tela (a estrela do pack, o campo que editou), não pelo botão. */
      description:
        "A alteração está só nesta tela — se sair agora, ela se perde. " +
        "O botão reenvia como estava quando falhou; se você mexeu depois, refaça pela tela." +
        (motivo ? ` Motivo: ${motivo}` : ""),
      action: { label: "Tentar novamente", onClick: () => void tentarNovamente() },
      cancel: { label: "Descartar", onClick: descartarFalhas },
    },
  );
}

/* ————— Gravação adiada (checklist fora do painel) —————
 *
 * Marcar item de checklist não gravava NADA. As três ações abaixo só chamavam
 * `setState`, e o painel de tarefa desligava o aviso de "alterações não salvas"
 * justamente por acreditar que elas gravavam — "grava direto na store" era
 * verdade, mas a store não é o banco. Nem salvava nem avisava, e o item vivia
 * só na memória do navegador até alguém recarregar.
 *
 * O banco contava a história: dos 11 itens gravados, 11 estavam marcados e
 * NENHUM em aberto. Não é que nascessem prontos — é que a lista só chegava lá
 * de carona numa gravação disparada por outra coisa, e a essa altura a pessoa
 * já tinha trabalhado nela. Item criado e deixado em aberto não sobrevivia.
 *
 * Quem usa isto hoje é o MODO FOCO, e é por causa dele que a gravação
 * automática existe: lá se marca item no meio do pomodoro e não há botão de
 * salvar em lugar nenhum. No painel de tarefa a decisão foi a oposta — o
 * checklist é rascunho local e sobe junto no Salvar, com tudo mais —, então o
 * painel não passa por aqui.
 *
 * Adiado, e não imediato, porque `salvarSatelites` APAGA e reinsere a lista
 * inteira a cada gravação: marcar cinco itens seguidos viraria cinco ciclos de
 * DELETE + INSERT. Guarda a versão mais recente e grava uma vez, quando a mão
 * parar. Falha cai em `avisarFalha`, com o aviso que não some e o botão de
 * tentar de novo. */
const ADIAMENTO_MS = 700;
const gravacoesAdiadas = new Map<string, { timer: number; tarefa: Task }>();

function agendarGravacao(t: Task): void {
  if (typeof window === "undefined") return;
  const anterior = gravacoesAdiadas.get(t.id);
  if (anterior) window.clearTimeout(anterior.timer);
  const timer = window.setTimeout(() => {
    // Lê do mapa, não do fecho: o timer que sobrevive é o último agendado, e é
    // a tarefa dele que vale.
    const alvo = gravacoesAdiadas.get(t.id);
    gravacoesAdiadas.delete(t.id);
    if (alvo) void gravarTarefa(alvo.tarefa);
  }, ADIAMENTO_MS);
  gravacoesAdiadas.set(t.id, { timer, tarefa: t });
}

/**
 * Grava agora o que estava adiado.
 *
 * Chamado ao fechar o painel de tarefa. Sem isto, marcar um item e fechar no
 * mesmo segundo deixaria a gravação no ar — e uma navegação em seguida
 * desmonta a árvore e leva o timer junto.
 */
export function gravarPendencias(): void {
  const pendentes = [...gravacoesAdiadas.values()];
  gravacoesAdiadas.clear();
  for (const p of pendentes) {
    if (typeof window !== "undefined") window.clearTimeout(p.timer);
    void gravarTarefa(p.tarefa);
  }
}

/**
 * Esquece o que estava adiado para UMA tarefa, sem gravar.
 *
 * Serve a um caso só, e ele é uma corrida real: marcar um item de checklist
 * agenda a gravação da tarefa como ela está AGORA; se a pessoa mudar o título
 * e salvar dentro dos 700ms, `updateTask` grava a versão nova e o timer
 * dispara em seguida com a versão velha — o título voltaria sozinho. Quem
 * salva escreve a tarefa inteira, checklist incluído, então o agendamento não
 * tem mais nada a acrescentar.
 */
export function descartarPendencias(taskId: string): void {
  const p = gravacoesAdiadas.get(taskId);
  if (!p) return;
  if (typeof window !== "undefined") window.clearTimeout(p.timer);
  gravacoesAdiadas.delete(taskId);
}

/* ————— Uma gravação por tarefa de cada vez —————
 *
 * `gravarTarefa` sai de dentro dos `setState` — é lá que a tarefa já com a
 * mudança existe —, e o React pode rodar a mesma função de atualização mais de
 * uma vez; um clique duplo faz o mesmo. Duas gravações da MESMA tarefa no ar
 * corriam uma contra a outra no servidor: `salvarSatelites` apaga e regrava as
 * listas, e a segunda batia na chave primária da primeira. O resultado era "Não
 * foi possível salvar" numa tarefa que o banco tinha acabado de gravar — com o
 * aviso preso na tela.
 *
 * Em fila, por tarefa: enquanto uma está no ar, só a versão mais nova espera.
 * As do meio não precisam ir, porque cada gravação manda a tarefa inteira. As
 * chaves são o id em minúsculas, para a fila valer qualquer que seja a caixa
 * com que a tarefa chegou. */
type GravacaoNaFila = { tarefa: Task; origem?: string; avisar: (() => void)[] };
const filasDeTarefa = new Map<string, { atual: GravacaoNaFila; proxima: GravacaoNaFila | null }>();

/**
 * Resolve quando a gravação desta tarefa que está na fila — se houver — terminou.
 *
 * Para quem fala com o servidor sobre a tarefa logo depois de criá-la ou salvá-la
 * (o "manter o prazo no fim de semana", 15/12/2026): o pedido não pode chegar
 * antes da tarefa existir, nem antes do prazo novo. Espera um giro antes de olhar
 * a fila porque `updateTask` grava de dentro do `setState`, que o React roda só
 * depois do clique.
 */
export async function esperarGravacaoDaTarefa(taskId: string): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
  const fila = filasDeTarefa.get(taskId.toLowerCase());
  if (!fila) return;
  await new Promise<void>((r) => (fila.proxima ?? fila.atual).avisar.push(r));
}

/** Quando o banco confirmou a última gravação de cada tarefa. Ver `sincronizar`. */
const confirmadaEm = new Map<string, number>();

/**
 * Põe a tarefa na fila de gravação. Resolve quando esta versão, ou uma mais
 * nova que a substituiu na fila, terminou — com sucesso ou com o aviso de falha.
 *
 * @param origem  Texto da linha "criou" quando esta gravação cria a tarefa:
 *                "criou pelo modelo de pack …", "… a partir da ata …". Numa
 *                tarefa que já existe, o servidor ignora.
 */
function gravarTarefa(t: Task, origem?: string): Promise<void> {
  if (!ehGuid(t.id)) return Promise.resolve(); // tarefa do formato antigo fica local
  const chave = t.id.toLowerCase();
  return new Promise((resolve) => {
    const fila = filasDeTarefa.get(chave);
    if (fila) {
      fila.proxima = {
        tarefa: t,
        // A origem só vale na criação, que é sempre a primeira da fila.
        origem: origem ?? fila.proxima?.origem,
        avisar: [...(fila.proxima?.avisar ?? []), resolve],
      };
      return;
    }
    const entrada: { atual: GravacaoNaFila; proxima: GravacaoNaFila | null } = {
      atual: { tarefa: t, origem, avisar: [resolve] },
      proxima: null,
    };
    filasDeTarefa.set(chave, entrada);
    void (async () => {
      for (;;) {
        await enviarTarefa(entrada.atual.tarefa, entrada.atual.origem);
        entrada.atual.avisar.forEach((avisar) => avisar());
        if (!entrada.proxima) break;
        entrada.atual = entrada.proxima;
        entrada.proxima = null;
      }
      filasDeTarefa.delete(chave);
    })();
  });
}

/**
 * Tarefas cuja versão nesta tela o banco ainda não tem — no ar, na fila, ou
 * que falharam —, mais as confirmadas depois de `desde`.
 *
 * A sincronização troca a lista inteira pelo que o banco devolveu, e o banco
 * não sabe dessas: a tarefa recém-criada sumia da tela até a leitura seguinte,
 * um minuto depois, e a alteração que falhou era apagada por baixo do aviso que
 * dizia "a alteração está só nesta tela". As confirmadas depois de `desde`
 * cobrem a corrida: a consulta pode ter saído antes do INSERT chegar.
 */
function tarefasSemConfirmacao(desde: number): Set<string> {
  const ids = new Set([...filasDeTarefa.keys(), ...gravacoesFalhadas.keys()]);
  for (const [id, quando] of confirmadaEm) {
    if (quando >= desde) ids.add(id);
    // Guarda-chuva contra crescer sem fim: passados cinco minutos, várias
    // sincronizações já trouxeram a versão confirmada.
    else if (Date.now() - quando > 5 * 60_000) confirmadaEm.delete(id);
  }
  return ids;
}

/**
 * Manda a tarefa inteira para o banco, e os satélites junto (ver abaixo). Só a
 * fila de `gravarTarefa` chama esta função.
 *
 * O histórico — a aba Timeline — não é escrito aqui. Quem grava é o servidor, a
 * partir do que cada gravação mudou; ver `historico.server.ts`. Este lado só
 * avisa que gravou, e a Timeline aberta vai buscar a versão nova.
 */
async function enviarTarefa(t: Task, origem?: string): Promise<void> {
  const chave = t.id.toLowerCase();
  try {
    const api = await import("@/lib/tarefas.functions");
    const { nova, ignorada, proxima } = await api.salvarTarefa({
      data: {
        id: t.id,
        title: t.title,
        description: t.description,
        sector: t.sector,
        assigneeId: t.assigneeId,
        projectId: t.projectId,
        frequency: t.frequency,
        status: t.status,
        priority: t.priority,
        score: t.score,
        dueDate: t.dueDate,
        dueTime: t.dueDate ? (t.dueTime ?? null) : null,
        /* Ausente (cópia da tarefa de antes do Gantt) = o servidor não mexe no início. */
        startDate: t.startDate,
        recurring: t.recurring,
        recurringUntil: t.recurringUntil,
        recurringMonthDay: t.recurringMonthDay,
        keepHistory: t.keepHistory,
        estimatedMinutes: t.estimatedMinutes,
        requireProof: t.requireProof,
        inPack: t.inPack,
        order: t.order,
        origin: origem,
        actualCompletionDate: t.actualCompletionDate ?? null,
        availableFrom: t.availableFrom ?? null,
        previousId: t.previousOccurrenceId ?? null,
      },
    });
    /* Os satélites acompanham a tarefa, na mesma gravação.
       Checklist, menções, etiquetas e dias de recorrência são regravados em
       bloco — são listas curtas, e a tarefa inteira já sobe a cada mudança.
       Comentários e histórico ficam de fora: eles só crescem, e regravá-los
       apagaria o que outra pessoa escreveu enquanto esta tinha a tarefa
       aberta.

       Mas SÓ quando esta cópia da tarefa sabe o que são os satélites dela.
       A listagem do login traz as listas vazias e as preenche depois, quando a
       tarefa é aberta; regravar em bloco a partir de uma tarefa não hidratada
       era mandar "apague tudo" para as quatro tabelas. E como arrastar um
       cartão grava a coluna inteira, um arrasto limpava todas as tarefas da
       coluna que ninguém tivesse aberto — em silêncio, com "Salvo." na tela.

       O servidor também se protege (campo ausente = não mexe), o que basta
       sozinho. Este lado evita a viagem inútil e deixa a intenção explícita.

       `ignorada`: era a próxima ocorrência e ela já existia — não há tarefa com
       este id para receber lista nenhuma. */
    if (t.satellitesLoaded && !ignorada) {
      const sat = await import("@/lib/tarefa-satelites.functions");
      await sat.salvarSatelites({
        data: {
          tarefaId: t.id,
          checklist: t.checklist.map((c) => ({
            text: c.text,
            done: c.done,
            soDestaVez: !!c.soDestaVez,
          })),
          mentions: t.mentions,
          tags: t.tags,
          recurringWeekdays: t.recurringWeekdays ?? [],
          newTask: nova,
        },
      });
    }
    avisarHistoricoMudou(t.id);
    /* A conclusão fez nascer a próxima ocorrência, e ela já vale para hoje: a
       store a põe no quadro agora, sem esperar a releitura da lista. */
    if (proxima && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<TarefaDoBanco>(EVENTO_OCORRENCIA_NASCEU, { detail: proxima }),
      );
    }
    /* Deu certo. Tira esta tarefa da lista de pendências: ela pode ter sido
       regravada por outro caminho — a pessoa mexeu de novo e dessa vez foi — e
       continuar na lista faria o aviso de erro insistir por algo já salvo.

       Confirma SEMPRE, inclusive ao marcar um item de checklist. Cheguei a
       confirmar só depois de um erro, para não fazer ruído; o raciocínio estava
       errado. Se o sucesso é silencioso, o silêncio não quer dizer nada — e a
       falha, que também é silenciosa até o aviso aparecer, se confunde com o
       funcionamento normal. Com confirmação constante, a ausência dela vira
       sinal por si só.

       O `id` compartilhado é o que evita a torre de avisos: arrastar um cartão
       dispara várias gravações seguidas, e cada uma substitui a anterior em vez
       de empilhar. 1,2s é o bastante para ser visto sem atrapalhar. */
    gravacoesFalhadas.delete(chave);
    confirmadaEm.set(chave, Date.now());
    if (toastDeFalhaAberto && gravacoesFalhadas.size === 0) toastDeFalhaAberto = false;
    // Com outra falha ainda pendente, o "Salvo." tomaria o lugar do aviso de
    // erro (mesmo `id`) e esconderia justamente o que falta salvar.
    if (gravacoesFalhadas.size === 0) {
      toast.success("Salvo.", { id: "gravacao-tarefa", duration: 1200, ...SEM_RESTO_DO_ERRO });
    }
  } catch (e) {
    console.warn("[fluxo] tarefa não gravou:", (e as Error)?.message);
    avisarFalha(t, e);
  }
}

/** Manda o modelo inteiro para o banco. Usado ao criar e ao atualizar. */
async function gravarPack(p: PackTemplate): Promise<void> {
  try {
    const api = await import("@/lib/packs.functions");
    await api.salvarPack({
      data: {
        id: p.id,
        name: p.name,
        description: p.description,
        scope: p.scope,
        targetJobTitle: p.targetJobTitle,
        targetUserId: p.targetUserId,
        items: p.items.map((i) => ({ title: i.title, estimatedMinutes: i.estimatedMinutes })),
      },
    });
  } catch (e) {
    console.warn("[fluxo] modelo de pack não gravou:", (e as Error)?.message);
  }
}

/** `onTime` nulo é a tarefa sem prazo: pontos cheios, sem bônus nem desconto. */
function computeScore(base: number, priority: Task["priority"], onTime: boolean | null): number {
  const mult = priorityMultiplier[priority];
  const modifier = onTime === null ? 1 : onTime ? 1.1 : 0.8;
  return Math.round(base * mult * modifier);
}

/** Do formato de `listarProjetos` para o da tela. */
function paraProjeto(p: ProjetoDoBanco): Project {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    status: p.status,
    ownerId: p.ownerId,
    memberIds: p.memberIds,
    sector: p.sector,
    dueDate: p.dueDate,
    createdAt: p.createdAt,
    createdBy: p.createdBy,
    color: p.color,
    photoUrl: p.photoUrl,
    // Anexos vêm por `listarAnexos` quando o projeto é aberto — a
    // lista não carrega arquivo de todos os projetos de uma vez.
    attachments: [],
  };
}

/* O que é do Fluxo, lido do banco depois que se sabe quem é a pessoa.

   Duas portas chegam aqui: o login, e a janela que recarregou com a sessão
   ainda valendo (ver `sessaoARestaurar`). As duas precisam da mesma carga —
   o `localStorage` guarda uma cópia, mas a cópia é de quando a pessoa entrou,
   e o que outra pessoa fez desde então só vem daqui. */
async function carregarDoBanco(
  id: string,
  setState: Dispatch<SetStateAction<Persisted>>,
): Promise<void> {
  try {
    const { meuPerfil } = await import("@/lib/perfil.functions");
    const p = await meuPerfil();
    setState((s) => ({
      ...s,
      users: s.users.map((x) =>
        x.id === id
          ? {
              ...x,
              score: p.pontuacao,
              streak: p.sequencia,
              contactCompleted: p.contatoConfirmado,
            }
          : x,
      ),
    }));

    /* O quadro de pessoas — quem mais existe no Fluxo.
       Sem isto, `users` continha só quem tinha logado NESTE navegador, e
       o efeito era duplo: ninguém aparecia no Contatos de ninguém, e o
       seletor de responsável de uma tarefa nova mostrava só a própria
       pessoa, o que tornava a delegação impossível. */
    const { listarPessoas } = await import("@/lib/perfil.functions");
    const { pessoas } = await listarPessoas();
    setState((s) => mesclarQuadro(s, pessoas));

    // Tema e paleta da pessoa, não da máquina.
    const { sincronizarPreferencias } = await import("@/lib/use-theme");
    await sincronizarPreferencias();

    /* As metas são coletivas: o alvo que o gerente traça vale para o
       setor inteiro. Vindas do banco, elas substituem por completo as
       locais — não há mescla, porque mesclar duas listas de meta produz
       alvos duplicados para a mesma pessoa e ninguém saberia qual vale.
       O banco passa a ser a verdade no instante em que ele responde. */
    const { listarMetas } = await import("@/lib/metas.functions");
    const { metas } = await listarMetas();
    setState((s) => ({ ...s, metas }));

    /* A contagem de chamadas volta no formato aninhado que o store usa:
       { quem chamou: { sala: { quem foi chamado: vezes } } }. Ela é
       sempre do ponto de vista de quem está logado, então só existe uma
       chave no primeiro nível. Antes isso morava no navegador — trocar de
       computador zerava "quem você mais chama" e a lista de recentes. */
    const { minhasContagens } = await import("@/lib/contagem-chamadas.functions");
    const { contagens } = await minhasContagens();
    if (contagens.length) {
      const porSala: Record<string, Record<string, number>> = {};
      for (const c of contagens) {
        porSala[c.sala] = { ...(porSala[c.sala] ?? {}), [c.paraPessoaId]: c.vezes };
      }
      setState((s) => ({ ...s, callCounts: { ...s.callCounts, [id]: porSala } }));
    }

    /* Projetos e modelos de pack: coletivos, como as metas.
       Um modelo de pack para "Supervisor de Operações" só faz sentido se
       outros supervisores puderem recebê-lo — no navegador, ele servia a
       uma pessoa só, o que anulava a ideia inteira.

       As duas listas substituem as locais em vez de mesclar. Mesclar
       produziria projetos duplicados assim que a mesma pessoa entrasse em
       dois computadores, e não haveria como saber qual dos dois é o bom. */
    const [{ listarProjetos }, { listarPacks }] = await Promise.all([
      import("@/lib/projetos.functions"),
      import("@/lib/packs.functions"),
    ]);
    const { listarTarefas } = await import("@/lib/tarefas.functions");
    const [proj, pk, tf] = await Promise.all([listarProjetos(), listarPacks(), listarTarefas()]);

    /* As tarefas do banco entram junto com as locais, não no lugar delas.
       Diferente de projetos e metas, aqui a mescla é necessária: o que já
       está no navegador foi criado antes desta migração e ainda não subiu.
       O id decide — quem veio do banco tem UUID, o que é local tem
       `t-mf3k2a`. Sem essa distinção, recarregar apagaria o trabalho não
       migrado de quem está usando o sistema hoje.

       Os satélites (checklist, comentários, histórico) vêm vazios: eles
       são o bloco D. Uma tarefa que volta do banco perde o checklist que
       tinha localmente — é a lacuna conhecida desta passagem, e some
       quando o bloco D entrar. */
    setState((s) => ({
      ...s,
      // As locais são as que ainda não subiram; as do banco entram
      // completas. A ordem coloca as do banco primeiro, como a consulta
      // já as devolve (por `ordem`, depois por data).
      tasks: [
        ...tf.tarefas.map((t) => ({
          ...t,
          comments: [],
          checklist: [],
          activity: [],
        })),
        ...s.tasks.filter((t) => !ehGuid(t.id)),
      ],
      projects: proj.projetos.map(paraProjeto),
      packTemplates: pk.packs,
    }));

    /* Conclusões e sineta — bloco E.
       As duas substituem por completo o que havia no navegador. É o
       mesmo raciocínio das metas, com um agravante: uma conclusão local
       e a sua cópia do banco são a MESMA conclusão com ids diferentes, e
       mesclar contaria os pontos duas vezes. O ranking passaria a premiar
       quem tem mais navegadores.

       A ordem aqui importa. Os avisos de prazo são gerados antes de a
       lista ser lida — invertido, o atraso de hoje só apareceria na sineta
       no login de amanhã. */
    const [conc, notif] = await Promise.all([
      import("@/lib/conclusoes.functions"),
      import("@/lib/notificacoes.functions"),
    ]);
    avisosDePrazoGeradosEm = Date.now();
    await notif.gerarAvisosDePrazo().catch(() => {});
    const [cn, nt] = await Promise.all([conc.listarConclusoes(), notif.listarNotificacoes()]);
    setState((s) => ({
      ...s,
      completions: cn.conclusoes,
      notifications: nt.notificacoes,
    }));

    /* As atas — bloco F.
       Mescla, e não substituição, ao contrário de tudo acima. O motivo é
       o único caso em que as duas listas não são a mesma coisa: uma ata
       gerada antes desta migração existe só aqui, e não tem cópia no
       banco para substituí-la. Trocar a lista apagaria da tela o registro
       de reuniões que aconteceram — e ata some é ata perdida, porque
       ninguém a redigita. O id decide, como nas tarefas. */
    const { listarAtas } = await import("@/lib/atas.functions");
    const { atas } = await listarAtas();
    setState((s) => ({
      ...s,
      minutes: [...atas, ...(s.minutes ?? []).filter((m) => !ehGuid(m.id))],
    }));
  } catch (e) {
    // Falhar aqui não pode impedir ninguém de trabalhar: a pessoa entra
    // com pontuação zerada e o número se acerta no próximo login.
    console.warn("[fluxo] perfil não carregou do banco:", (e as Error)?.message);
  }
}

export function FluxoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Persisted>(() => load());
  /* As tarefas como estão AGORA, inclusive as criadas nesta mesma volta, antes
     de a tela renderizar de novo. Ver `createTask`. */
  const tarefasAgoraRef = useRef(state.tasks);
  tarefasAgoraRef.current = state.tasks;
  const [taskDialog, setTaskDialog] = useState<TaskDialogState>({ open: false });
  const [quickCreate, setQuickCreate] = useState<{
    open: boolean;
    status?: Status;
    dueDate?: string;
    assigneeId?: string;
  }>({ open: false });

  /* A janela recarregou com alguém dentro: confere o cookie e volta.

     O id é lido no primeiro render, e não num efeito, porque o layout decide no
     primeiro efeito dele se manda para o login — e o efeito do filho roda antes
     do deste provider. Só vale se a pessoa estiver no quadro guardado: é de lá
     que a tela tira nome, papel e setor até a carga do banco chegar.

     Quem responde é a IAM, pelo cookie:
     - a mesma pessoa: volta para dentro;
     - outra pessoa: alguém entrou com outra conta em outra aba deste navegador,
       e o cookie agora é dela. Esta janela não entra como ninguém;
     - token recusado, ou cookie nenhum: login;
     - a IAM sem responder, ou o próprio Fluxo sem responder — que é justamente
       o minuto do deploy: volta para dentro. É a regra da conferência periódica
       no layout (ninguém sai porque um servidor soluçou), e a primeira
       conferência com a IAM de pé corrige o que tiver de ser corrigido. Até lá
       o servidor recusa sozinho o que o cookie não autoriza. */
  const [sessaoARestaurar, setSessaoARestaurar] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const id = lerSessaoDaJanela();
    return id && state.users.some((u) => u.id === id) ? id : null;
  });
  useEffect(() => {
    const id = sessaoARestaurar;
    if (!id) return;
    let vivo = true;
    void (async () => {
      let voltar: boolean;
      try {
        const r = await iamMe();
        voltar = r.autenticado ? String(r.usuarioId) === id : r.motivo === "indisponivel";
      } catch {
        voltar = true;
      }
      if (!vivo) return;
      if (voltar) {
        setState((s) => ({ ...s, currentUserId: id, isAuthenticated: true }));
        void carregarDoBanco(id, setState);
      } else {
        marcarSessaoDaJanela(null);
      }
      setSessaoARestaurar(null);
    })();
    return () => {
      vivo = false;
    };
  }, [sessaoARestaurar]);

  /* Persistência local, agora protegida.
   *
   * Esta linha rodava sem `try`, a cada mudança de estado. Com anexo guardado
   * como base64 dentro do estado, um arquivo de 3 MB virava ~4 MB de texto
   * neste JSON — e o `localStorage` costuma ter 5 MB por origem. Estourada a
   * cota, o `setItem` lança `QuotaExceededError` de dentro de um efeito, e a
   * partir daí NADA mais persistia: nem tarefa, nem preferência, nem tema.
   * Anexar um PDF quebrava a persistência do app inteiro, em silêncio e sem
   * relação aparente.
   *
   * O anexo saiu do estado — hoje guardamos `/api/anexo/<id>`, não o arquivo —,
   * então a causa principal foi embora. Isto aqui é o cinto: a falha vira um
   * aviso uma vez, e o app continua funcionando com o servidor como fonte da
   * verdade, que é o que ele já é.
   */
  const avisouCotaRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch (e) {
      if (!avisouCotaRef.current) {
        avisouCotaRef.current = true;
        console.warn("[fluxo] estado local não coube no navegador:", (e as Error)?.message);
        toast.warning("O armazenamento local do navegador encheu.", {
          description:
            "Seus dados continuam salvos no servidor. Se algo parecer desatualizado, recarregue a página.",
          duration: 12_000,
        });
      }
    }
  }, [state]);

  /* A Timeline da tarefa aberta acompanha o que o servidor grava.
   *
   * O histórico é escrito no servidor, então depois de mudar o status, marcar
   * um item ou anexar um arquivo a tela não tem a linha nova — ela precisa ir
   * buscar. Só para a tarefa aberta no painel: as outras leem o histórico
   * inteiro quando forem abertas, e buscar para todas faria arrastar um cartão
   * (que grava a coluna inteira) disparar uma leitura por cartão da coluna.
   *
   * `rodada` descarta resposta velha: duas gravações seguidas disparam duas
   * leituras, e a primeira pode chegar por último. */
  const tarefaAbertaRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    tarefaAbertaRef.current = taskDialog.open ? taskDialog.editingId : undefined;
  }, [taskDialog]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    let rodada = 0;
    const aoMudar = (e: Event) => {
      const tarefaId = (e as CustomEvent<DetalheDoHistorico>).detail?.tarefaId;
      if (!tarefaId || tarefaId !== tarefaAbertaRef.current) return;
      const minha = ++rodada;
      void (async () => {
        try {
          const { carregarHistorico } = await import("@/lib/tarefa-satelites.functions");
          const { activity } = await carregarHistorico({ data: { tarefaId } });
          if (minha !== rodada) return;
          setState((s) => ({
            ...s,
            tasks: s.tasks.map((t) =>
              t.id === tarefaId
                ? { ...t, activity: activity.map((a) => ({ ...a, kind: a.kind as ActivityKind })) }
                : t,
            ),
          }));
        } catch (err) {
          console.warn("[fluxo] histórico não recarregou:", (err as Error)?.message);
        }
      })();
    };
    window.addEventListener(EVENTO_HISTORICO, aoMudar);
    return () => window.removeEventListener(EVENTO_HISTORICO, aoMudar);
  }, []);

  /* A ocorrência que nasceu agora entra no quadro na hora (08/12/2026): a de
     hoje, depois de concluir com atraso a de ontem, e a de fora do pack, que
     nasce ao concluir. Antes ela esperava a releitura completa da lista, até 5
     minutos. Se a releitura chegar antes, ela já está lá e nada muda. Os
     satélites vêm vazios, como na releitura. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const aoNascer = (e: Event) => {
      const t = (e as CustomEvent<TarefaDoBanco>).detail;
      if (!t?.id) return;
      const chave = t.id.toLowerCase();
      setState((s) =>
        s.tasks.some((x) => x.id.toLowerCase() === chave)
          ? s
          : { ...s, tasks: [...s.tasks, { ...t, comments: [], checklist: [], activity: [] }] },
      );
    };
    window.addEventListener(EVENTO_OCORRENCIA_NASCEU, aoNascer);
    return () => window.removeEventListener(EVENTO_OCORRENCIA_NASCEU, aoNascer);
  }, []);

  /* === Ponte do WhatsApp ===
     O que havia aqui era um canal em tempo real do Supabase escutando a tabela
     onde o bot gravava. Cada linha nova era comparada com o usuário logado e,
     se fosse dele, virava uma tarefa LOCAL com id `wa-<algo>` — que não era uma
     tarefa de verdade: não entrava no quadro de mais ninguém, não pontuava e
     não podia ser delegada. O controle do que já tinha sido consumido morava
     numa chave do `localStorage`, então trocar de computador fazia tudo
     reaparecer, e quem nunca abrisse o Fluxo simplesmente não recebia.

     Agora o bot grava em `gestor.entrada_whatsapp` e a tarefa nasce no
     servidor, em `gestor.tarefas`, como qualquer outra. Sobrou esta consulta,
     que existe por um motivo só: a lista de tarefas é carregada no login, então
     sem ela uma mensagem mandada agora só apareceria no login seguinte. O id da
     tarefa é o próprio controle de duplicata — a lista de "já consumidos"
     deixou de existir.

     O minuto é proposital e não tem relação com os tempos das chamadas: lá o
     intervalo está calibrado para alguém atender um telefone tocando. Aqui a
     pessoa mandou uma mensagem e vai olhar o quadro; um minuto é imperceptível,
     e o custo é uma consulta que bate num índice filtrado. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!state.isAuthenticated || !state.currentUserId) return;

    let vivo = true;
    const buscar = async () => {
      try {
        const { tarefasDoWhatsapp } = await import("@/lib/whatsapp.functions");
        const { tarefas } = await tarefasDoWhatsapp();
        if (!vivo || tarefas.length === 0) return;
        setState((s) => {
          const conhecidas = new Set(s.tasks.map((t) => t.id));
          const novas = tarefas
            .filter((t) => !conhecidas.has(t.id))
            .map((t) => ({
              // Os satélites chegam quando a tarefa é aberta, como no login.
              ...t,
              comments: [],
              checklist: [],
              activity: [],
            }));
          return novas.length ? { ...s, tasks: [...novas, ...s.tasks] } : s;
        });
      } catch (e) {
        console.warn("[fluxo] entrada do WhatsApp não carregou:", (e as Error)?.message);
      }
    };

    void buscar();
    const relogio = setInterval(buscar, 60_000);
    return () => {
      vivo = false;
      clearInterval(relogio);
    };
  }, [state.currentUserId, state.isAuthenticated]);

  /* Os avisos de prazo saíram daqui.
     Eram gerados na montagem, varrendo as tarefas VISÍVEIS e endereçando cada
     aviso ao responsável — então um supervisor produzia avisos para a equipe
     inteira, que ficavam no navegador dele. Agora cada pessoa gera os seus, no
     login, em `gerarAvisosDePrazo`. Ver `notificacoes.functions.ts`. */

  /**
   * Placeholder para quando ainda não há ninguém na lista.
   *
   * Antes esta linha terminava em `state.users[0]!`, e aquele `!` era uma
   * promessa que só o dado falso cumpria: o seed nascia com nove pessoas, então
   * a lista nunca estava vazia. Sem ele, `currentUser` viraria `undefined` e a
   * primeira leitura de `.role` logo abaixo derrubaria o app inteiro.
   *
   * Isto acontece de verdade entre o carregamento da página e o `loginFromIam`,
   * e em qualquer navegador que abra o app com o armazenamento limpo.
   *
   * O `id` vazio é proposital: nenhuma tarefa aponta para "", então este objeto
   * nunca casa com nada nem aparece em ranking, em atribuição ou em menção. Ele
   * só existe para o tipo continuar sendo `User` e não `User | undefined`.
   */
  const currentUser = useMemo(
    () =>
      state.users.find((u) => u.id === state.currentUserId) ?? state.users[0] ?? USUARIO_AUSENTE,
    [state.users, state.currentUserId],
  );

  const atasSemConfirmacao = useRef(new Map<string, symbol>());
  const recarregarAtas = useCallback(async () => {
    const pessoa = currentUser.id;
    if (!pessoa) return;
    const noInicio = new Set(atasSemConfirmacao.current.keys());
    const { listarAtas } = await import("@/lib/atas.functions");
    const { atas } = await listarAtas();
    setState((s) => {
      if (s.currentUserId !== pessoa) return s;
      const locais = s.minutes ?? [];
      const preservar = new Set([
        ...noInicio,
        ...atasSemConfirmacao.current.keys(),
        ...locais.filter((ata) => !ehGuid(ata.id)).map((ata) => ata.id),
      ]);
      return { ...s, minutes: mesclarAtas(atas, locais, preservar) };
    });
  }, [currentUser.id]);

  /**
   * Quem pode ser responsável por uma tarefa: a empresa inteira.
   *
   * Era escalonado por papel — gerência via todos, supervisão via os seus
   * diretos, e colaborador via só a si mesmo. Na prática isso travava o
   * trabalho horizontal: quem precisa pedir algo para outra área não podia
   * sequer escolher a pessoa, e a lista aparecia com um nome só (o próprio),
   * o que parecia defeito de tela.
   *
   * Decisão do usuário, 09/09/2026, dita com todas as letras: qualquer pessoa
   * pode delegar para qualquer pessoa, independente de setor. O que isso abre
   * é real — um colaborador pode atribuir tarefa a um diretor —, e a contenção
   * passa a ser social, não técnica: toda tarefa mostra quem a criou, e a
   * pessoa pode devolver.
   *
   * O que NÃO mudou, e é o que importa para segurança: quem LÊ o quê continua
   * decidido no servidor, tarefa a tarefa, em `listarTarefas`. Ver poder
   * escolher alguém como responsável não dá acesso às tarefas dessa pessoa.
   */
  const visibleUsersForAssign = (): User[] => state.users;

  const canAssignTo = (targetUserId: string) =>
    visibleUsersForAssign().some((u) => u.id === targetUserId);

  /**
   * Aviso de conclusão, com desfazer.
   *
   * Mora aqui e não nas telas porque são oito lugares que concluem tarefa — do
   * kanban ao modo foco — e o nono nasceria mudo. Os dois caminhos que chegam
   * em "concluida" (updateTask e moveTask) chamam esta função.
   *
   * `depois` é a tarefa com o que esta gravação muda: a janela da tarefa pode
   * concluir e mexer na repetição de uma vez só, e é a repetição de DEPOIS que
   * decide se a série acabou.
   */
  const avisarConclusao = (anterior: Task, depois: Task = anterior) => {
    // Não anunciar o que vai ser barrado: sem comprovante a conclusão não passa.
    if (anterior.requireProof && !taskHasProof(anterior)) return;
    /* Fim da série (08/12/2026): era a última antes do "repetir até", e a
       próxima não vai nascer. Pergunta se continua — em 25/11, 32 séries de
       pack pararam assim sem ninguém perceber. Só para quem pode estender (a
       mesma regra do servidor em `estenderSerie`). */
    if (
      ehUltimaPeloLimite(depois) &&
      !temOcorrenciaDepois(depois, state.tasks) &&
      (depois.assigneeId === currentUser.id ||
        podeMexerNoConteudo(depois, currentUser, state.users))
    ) {
      avisarFimDaSerie({ ...depois, status: "concluida" });
    }
    const voltarPara = anterior.status;
    /* Recorrente: o aviso diz quando ela volta. No pack, "amanhã" ou o dia;
       fora dele, a próxima já nasceu agora (08/12/2026) e entra na lista com o
       selo "Próxima repetição". */
    const volta = proximaOcorrencia(depois);
    empilharDesfazer({
      label: `Concluída: ${anterior.title}`,
      descricao: !volta
        ? undefined
        : depois.inPack
          ? quandoVoltaNoPack(volta)
          : `A próxima repetição já entrou na lista e vence ${rotuloDoVencimento(volta)}.`,
      undo: () =>
        setState((s) => {
          // Desfazer honesto: concluir também creditou pontos e gravou uma
          // entrada em completions. Voltar só o status deixaria placar fantasma.
          const i = s.completions.map((c) => c.taskId).lastIndexOf(anterior.id);
          const entrada = i >= 0 ? s.completions[i] : null;

          /* E a volta precisa chegar no banco.
             Sem esta gravação o desfazer era só efeito de tela: no servidor a
             tarefa continuava concluída e a linha de `gestor.conclusoes` valendo,
             então o ponto voltava no login seguinte. Quem apaga a conclusão é o
             próprio servidor, ao ver `concluida_em` voltar a ser nula. */
          const atual = s.tasks.find((t) => t.id === anterior.id);
          if (atual) void gravarTarefa(comConclusao("concluida", { ...atual, status: voltarPara }));

          return {
            ...s,
            tasks: s.tasks.map((t) =>
              t.id === anterior.id ? comConclusao("concluida", { ...t, status: voltarPara }) : t,
            ),
            completions: entrada ? s.completions.filter((_, k) => k !== i) : s.completions,
            users: entrada
              ? s.users.map((u) =>
                  u.id === entrada.userId
                    ? { ...u, score: Math.max(0, u.score - entrada.points) }
                    : u,
                )
              : s.users,
          };
        }),
    });
  };

  const handleCompletionSideEffects = (s: Persisted, prev: Task, next: Task): Persisted => {
    // Comemoração visual (sorteia 1 de 5 animações). Fora do ciclo de render.
    if (typeof window !== "undefined") {
      queueMicrotask(() => {
        void import("@/components/celebration").then((m) => m.celebrate());
      });
    }
    // Sem prazo: neutra nos pontos e nunca atrasada — igual ao servidor.
    // O pack vence no fim do dia, não no horário — ver `venceEm`.
    const onTime = next.dueDate ? venceEm(next) >= Date.now() : null;
    const points = computeScore(next.score, next.priority, onTime);

    // users score + streak recompute (simple: latest completion day)
    const users = s.users.map((u) =>
      u.id === next.assigneeId ? { ...u, score: u.score + points } : u,
    );

    /* Esta entrada é otimista: existe para o número subir na hora, junto com a
       comemoração. A conclusão de verdade é gravada pelo servidor, dentro do
       mesmo comando que muda a situação da tarefa, e substitui esta lista
       inteira no próximo login.

       As duas contas são a mesma fórmula, então o número não pula. O único
       ponto em que podem discordar é uma tarefa concluída no segundo exato do
       prazo: aqui o relógio é o do computador, lá é o do banco. */
    const completions: CompletionEntry[] = [
      ...s.completions,
      {
        id: rid("cp"),
        taskId: next.id,
        userId: next.assigneeId,
        points,
        priority: next.priority,
        onTime: onTime ?? true,
        at: nowIso(),
      },
    ];

    /* O aviso "tarefa concluída" para quem pediu a tarefa saiu daqui: quem o
       escreve agora é o servidor, no mesmo comando que grava a conclusão. Antes
       ele era empilhado neste navegador, endereçado a outra pessoa — e como a
       sineta só mostra o que é do próprio dono, ninguém nunca o viu. */

    /* A linha "concluiu" da Timeline é escrita pelo servidor, no mesmo comando
       que grava a conclusão. Anotada aqui, ela sumia na próxima vez que a
       tarefa era aberta. */
    const tasks = s.tasks.map((t) => (t.id === next.id ? next : t));

    /* A próxima ocorrência da série não sai mais daqui: o servidor a cria no
       mesmo pedido que grava a conclusão (ver `criarProximaOcorrencia`, em
       tarefas.functions.ts). Criada por esta tela, ela dependia de uma segunda
       gravação — se falhasse, ou a janela fechasse no meio, a série parava sem
       aviso. Ela continua nascendo amanhã à meia-noite, no pack se a de hoje
       estava, com o checklist desmarcado; a sincronização a traz quando o dia
       chega. */
    void prev;

    return { ...s, tasks, users, completions };
  };

  /* Os satélites chegam quando a tarefa é aberta, não na listagem.
     Trazer checklist, comentários e histórico de todas as tarefas no login
     seria seis consultas por tarefa para desenhar um quadro que mostra só
     título e prazo. Aqui é uma consulta por tabela, uma vez, para a tarefa
     que a pessoa está de fato olhando — no painel da tarefa e no modo foco.

     Como é assíncrono, a tela abre com o que já está em memória e se completa
     em seguida — o mesmo padrão do perfil no login. */
  const hidratarTarefa = (id: string) => {
    if (!ehGuid(id)) return;
    void (async () => {
      try {
        const { carregarSatelites } = await import("@/lib/tarefa-satelites.functions");
        const s = await carregarSatelites({ data: { tarefaId: id } });
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === id
              ? {
                  ...t,
                  // Daqui em diante esta tarefa pode ser regravada por
                  // inteiro: as listas abaixo são o que o banco tem, não o
                  // vazio da listagem. Ver `satellitesLoaded` em Task.
                  satellitesLoaded: true,
                  checklist: s.checklist,
                  mentions: s.mentions,
                  tags: s.tags,
                  recurringWeekdays: s.recurringWeekdays,
                  /* Os anexos vêm junto agora. Este `attachments: []` era
                     fixo: mesmo depois de o arquivo passar a subir para o
                     Blob, ele não reapareceria ao abrir a tarefa de novo. */
                  attachments: s.attachments,
                  comments: s.comments.map((c) => ({
                    id: c.id,
                    userId: c.userId,
                    text: c.text,
                    at: c.at,
                    attachments: c.attachments.length ? c.attachments : undefined,
                  })),
                  activity: s.activity.map((a) => ({
                    id: a.id,
                    userId: a.userId,
                    kind: a.kind as ActivityKind,
                    text: a.text,
                    at: a.at,
                  })),
                }
              : t,
          ),
        }));
      } catch (e) {
        console.warn("[fluxo] detalhes da tarefa não carregaram:", (e as Error)?.message);
      }
    })();
  };

  const store: Store = {
    ...state,
    restaurandoSessao: sessaoARestaurar !== null,
    login: (id) =>
      setState((s) => ({
        ...s,
        isAuthenticated: true,
        currentUserId: s.users.some((u) => u.id === id) ? id : s.currentUserId,
      })),
    loginFromIam: (u) => {
      const id = String(u.id);
      setState((s) => {
        const existente = s.users.find((x) => x.id === id);
        // Identidade vem da IAM; cargo, setor e hierarquia das tabelas de
        // colaboradores. Só a pontuação é do Fluxo e sobrevive ao relogin.
        const base = {
          name: u.nome,
          role: u.role,
          avatar: u.avatar,
          jobTitle: u.funcao || u.papeis[0] || "",
          sector: u.setorId || "sem-setor",
          email: u.email ?? existente?.email,
          phone: u.telefone ?? existente?.phone,
        };
        // O supervisor só vira vínculo quando essa pessoa também já tiver entrado.
        // O `!== id` é rede de segurança: pai apontando para si trava o passeio
        // por ancestrais em Contatos. O servidor já evita isso, mas o custo de
        // um laço infinito na tela não justifica confiar em uma camada só.
        const achado = u.supervisorNome
          ? s.users.find(
              (x) => x.name.trim().toLowerCase() === u.supervisorNome!.trim().toLowerCase(),
            )?.id
          : undefined;
        const supervisorId = achado && achado !== id ? achado : undefined;

        const user: User = existente
          ? { ...existente, ...base, supervisorId: supervisorId ?? existente.supervisorId }
          : { id, ...base, score: 0, streak: 0, supervisorId };

        return {
          ...s,
          users: existente ? s.users.map((x) => (x.id === id ? user : x)) : [...s.users, user],
          currentUserId: id,
          isAuthenticated: true,
        };
      });

      /* O que é do Fluxo vem do banco, logo depois.

         Repare no `score: 0, streak: 0` acima: numa máquina onde a pessoa nunca
         entrou, ela nascia zerada. A pontuação vivia no `localStorage`, então
         trocar de computador apagava a sequência de quem estava há semanas sem
         falhar um dia.

         A busca é assíncrona e não segura o login — a tela entra na hora, com
         zero, e corrige quando a resposta chega. É a mesma escrita otimista de
         sempre, ao contrário: mostra primeiro, confere depois. */
      void carregarDoBanco(id, setState);
      marcarSessaoDaJanela(id);
    },
    logout: () => {
      // Derruba também a sessão da IAM. Sem isto o cookie httpOnly sobreviveria
      // ao "sair" e a próxima pessoa na mesma máquina herdaria a sessão.
      // No-op quando a IAM está desligada; nunca deixa o logout local falhar.
      void iamLogout().catch(() => {});
      marcarSessaoDaJanela(null);
      setState((s) => ({ ...s, isAuthenticated: false }));
    },
    setCurrentUserId: (id) => setState((s) => ({ ...s, currentUserId: id })),
    currentUser,

    createTask: (t, opcoes) => {
      /* Tudo o que sai da tela — o id, a gravação, o envio do anexo — acontece
         aqui fora, e o `setState` lá embaixo só acrescenta a tarefa pronta.

         Estava tudo dentro da função de atualização, e o React pode executar
         essa função mais de uma vez: sempre em desenvolvimento (StrictMode) e,
         em produção, quando a criação coincide com outra atualização — a
         sincronização de 60s, por exemplo. Cada execução gerava um id novo e
         gravava: em 24/09 uma tarefa criada uma vez virou duas no banco, 7ms
         uma da outra, e a segunda apareceu em "A fazer" na sincronização
         seguinte. Com o id fixado aqui, repetir a atualização não cria nada.

         A ordem sai de `tarefasAgoraRef`, e não do `state` desta renderização,
         porque a grade e o pack criam várias de uma vez, antes de a tela
         renderizar de novo: cada chamada precisa ver as anteriores, como via
         quando a conta era feita dentro do `setState`. */
      /* UUID, e não mais `t-mf3k2a-x9d1`.
         É o que permite a tarefa entrar em `gestor.tarefas` — e, de quebra,
         é o que destrava o anexo de tarefa e de comentário, que precisavam
         de um dono com id de banco. */
      const id = novoId();
      const antes = tarefasAgoraRef.current;
      const maxOrder =
        Math.max(0, ...antes.filter((x) => x.status === t.status).map((x) => x.order)) + 1;
      // `comConclusao`: o painel deixa criar a tarefa já como concluída.
      const task: Task = comConclusao(undefined, {
        ...t,
        id,
        createdAt: nowIso(),
        order: maxOrder,
        comments: [],
        checklist: t.checklist ?? [],
        // Nasce completa: checklist, menções e etiquetas vieram do formulário,
        // então estas listas são a verdade e podem ser gravadas.
        satellitesLoaded: true,
        // O "criou" é escrito pelo servidor, ao inserir a tarefa.
        activity: [],
      });
      tarefasAgoraRef.current = [task, ...antes];

      /* É a gravação que faz a delegação chegar: até hoje isto terminava no
         `setState`, com a tarefa no navegador de quem criou, e quem recebeu
         nunca soube.

         Os avisos de "nova tarefa" e de menção também saíam daqui, montados
         corretamente e endereçados a outras pessoas — para ficar guardados
         nesta máquina, onde a sineta de ninguém os leria. Quem os escreve
         agora é o servidor: a atribuição em `salvarTarefa`, a menção em
         `salvarSatelites`, cada um no comando que cria o fato. */
      const gravada = gravarTarefa(task, opcoes?.origem);

      /* Anexo escolhido antes da tarefa existir.
         A grade de criação em massa deixa anexar arquivo numa linha que ainda
         não é tarefa, e o dono do anexo precisa de um id de banco — que só
         nasce aqui em cima. Por isso o envio acontece depois, e o estado é
         corrigido quando volta: o que fica guardado é o endereço, nunca o
         base64.

         A tarefa entra na lista com `attachments` vazio de propósito. Guardar
         o base64 "só até subir" era o suficiente para estourar a cota do
         localStorage, que é gravado a cada mudança de estado. */
      const pendentes = task.attachments ?? [];
      if (pendentes.length && ehGuid(id)) {
        void (async () => {
          /* Depois da tarefa gravada: o servidor só aceita anexo em tarefa que
             exista e que quem envia enxergue. Saindo juntos, o arquivo podia
             chegar antes da tarefa e ser recusado. */
          await gravada;
          const { subirAnexos } = await import("@/lib/anexo-upload");
          const enviados = await subirAnexos("tarefa", id, pendentes);
          if (!enviados.length) return;
          if (enviados.some((x) => /^(audio|video)\//.test(x.type))) {
            void import("@/components/midia-no-cartao").then((m) => m.renovarMidiaDaTarefa(id));
          }
          setState((s2) => ({
            ...s2,
            tasks: s2.tasks.map((t2) => (t2.id === id ? { ...t2, attachments: enviados } : t2)),
          }));
        })();
      }

      // Repetida pelo React, esta atualização acrescenta a MESMA tarefa.
      setState((s) => ({ ...s, tasks: [{ ...task, attachments: [] }, ...s.tasks] }));
      return id;
    },

    updateTask: (id, patch) => {
      const anterior = state.tasks.find((t) => t.id === id);
      if (patch.status === "concluida" && anterior && anterior.status !== "concluida") {
        avisarConclusao(anterior, { ...anterior, ...patch });
      }
      setState((s) => {
        const prev = s.tasks.find((t) => t.id === id);
        if (!prev) return s;
        if (
          patch.status &&
          patch.status !== prev.status &&
          blockIfMissingProof(prev, patch.status)
        ) {
          return s;
        }
        const next = comConclusao(prev.status, { ...prev, ...patch } as Task);

        /* Os avisos de menção e de repasse eram montados aqui, com o mesmo
           destino de sempre: o `localStorage` de quem editou. O servidor agora
           compara o antes e o depois da própria linha — é a única versão que
           acerta, porque só ele sabe quem era o responsável ANTES desta
           gravação. O navegador sabe o que ele mesmo tinha em tela, que não é a
           mesma coisa quando duas pessoas mexem na tarefa no mesmo dia. */

        /* Status, responsável e prazo viram linha da Timeline no servidor,
           comparando o antes e o depois da própria linha em `salvarTarefa`. */

        /* Grava a tarefa já com a mudança aplicada.
           Sai daqui de dentro porque `salvarTarefa` regrava a linha inteira e
           precisa do objeto completo — montá-lo fora exigiria ler o estado de
           novo e correria o risco de pegar a versão anterior ao `patch`. */
        void gravarTarefa(next);

        const base: Persisted = {
          ...s,
          tasks: s.tasks.map((t) => (t.id === id ? next : t)),
        };
        if (patch.status === "concluida" && prev.status !== "concluida") {
          return handleCompletionSideEffects(base, prev, next);
        }
        return base;
      });
    },

    /**
     * Tira a tarefa do quadro. O nome continua `deleteTask` porque é assim que
     * uma dúzia de telas a chamam — o que mudou é o que ela faz.
     *
     * Nada é apagado. Arquivar resolve o mesmo problema de quem clica (sumir
     * com o que não interessa mais) sem reescrever o passado: a conclusão
     * continua no placar, e a tarefa volta se tiver sido um engano.
     *
     * Recorrente (09/12/2026): `serie` diz se sai só esta (a série continua, e
     * o servidor cria a próxima) ou a série toda (saem também as outras
     * ocorrências abertas). Sem `serie`, sai só esta, como sempre foi.
     */
    deleteTask: (id, opcoes) => {
      const serie = opcoes?.serie;
      const alvo = state.tasks.find((t) => t.id === id);
      const mesmoId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
      /* "A série toda": as outras abertas que esta tela já tem saem junto, na
         hora. Quem decide quais saem de fato é o servidor — ver a resposta. */
      const daSerie =
        serie === "todas" && alvo?.recurring
          ? state.tasks.filter(
              (t) =>
                t.id !== id &&
                t.recurring &&
                t.title === alvo.title &&
                t.assigneeId === alvo.assigneeId &&
                t.status !== "concluida",
            )
          : [];
      const tiradas = alvo ? [alvo, ...daSerie] : daSerie;

      /* Põe tarefas de volta na tela: no desfazer, e quando o servidor não
         arquiva. Só as que ainda não estão lá — as duas coisas podem acontecer
         com a mesma tarefa. */
      const devolver = (quais: Task[] = tiradas) => {
        setState((s) => {
          const faltam = quais.filter((q) => !s.tasks.some((t) => t.id === q.id));
          return faltam.length > 0 ? { ...s, tasks: [...faltam, ...s.tasks] } : s;
        });
      };
      const sincronizar = () => window.dispatchEvent(new CustomEvent("fluxo:sincronizar"));

      setState((s) => ({
        ...s,
        tasks: s.tasks.filter((t) => !tiradas.some((x) => x.id === t.id)),
      }));

      /* O servidor confere de novo quem pode: quem criou, a chefia ou a
         gerência — a tela não é a fechadura. Se ele não arquivar, a tarefa
         volta e a pessoa fica sabendo. Antes ela sumia daqui, continuava no
         banco e reaparecia na sincronização seguinte, sem explicação. */
      const resposta = !ehGuid(id)
        ? Promise.resolve(null)
        : import("@/lib/tarefas.functions")
            .then((api) => api.arquivarTarefa({ data: { id, ...(serie ? { serie } : {}) } }))
            .then((r) => {
              if (!r.ok) {
                devolver();
                toast.error("A tarefa não foi excluída", {
                  description: "Só quem criou, a chefia ou a gerência podem excluir.",
                });
                return null;
              }
              /* Volta o que o servidor não tirou (uma ocorrência de que esta
                 pessoa não é dona), e sai o que ele tirou e esta tela não
                 sabia. A próxima do "só esta" pode já ter nascido: a lista relê. */
              devolver(daSerie.filter((t) => !r.outras.some((o) => mesmoId(o, t.id))));
              if (r.outras.length > 0) {
                setState((s) => ({
                  ...s,
                  tasks: s.tasks.filter((t) => !r.outras.some((o) => mesmoId(o, t.id))),
                }));
              }
              if (r.proxima) sincronizar();
              return r;
            })
            .catch((e) => {
              console.warn("[fluxo] tarefa não arquivou:", (e as Error)?.message);
              devolver();
              toast.error("A tarefa não foi excluída", {
                description: "O servidor não respondeu. Tente de novo em instantes.",
              });
              return null;
            });

      // Desfazer é barato agora que nada some de verdade.
      const nome = alvo?.title ? `"${alvo.title}" excluída` : "Tarefa excluída";
      empilharDesfazer({
        label:
          serie === "todas"
            ? `${nome}, com a série toda`
            : serie === "esta"
              ? `${nome}, só esta (a série continua)`
              : nome,
        undo: () => {
          devolver();
          if (!ehGuid(id)) return;
          /* Espera a exclusão terminar: desarquivar antes de ela chegar ao
             banco deixaria a tarefa arquivada mesmo depois do desfazer. */
          void resposta
            .then(async (r) => {
              if (!r) return;
              const api = await import("@/lib/tarefas.functions");
              await api.arquivarTarefa({
                data: {
                  id,
                  arquivar: false,
                  ...(r.outras.length > 0 || r.proxima
                    ? { desfazer: { outras: r.outras, proxima: r.proxima } }
                    : {}),
                },
              });
              if (r.outras.length > 0 || r.proxima) sincronizar();
            })
            .catch(() => {});
        },
      });
    },

    reorderTasks: (orderedIds) => {
      setState((s) => {
        /* Reaproveita os números de ordem que essas tarefas JÁ tinham, só
           redistribuídos na sequência nova (relato do usuário, 08/10/2026:
           "não salva a ordem"). Cada tela manda só o recorte que mostra — uma
           pessoa no Delegar, um dia no calendário, a lista filtrada — e antes
           ele virava 0, 1, 2…: os números colidiam com os das tarefas
           escondidas, e a ordem aparecia embaralhada na tela seguinte. */
        const porId = new Map(s.tasks.map((t) => [t.id, t]));
        const ids = orderedIds.filter((id) => porId.has(id));
        const vagas = ids.map((id) => porId.get(id)!.order).sort((a, b) => a - b);
        // Estritamente crescente: números repetidos não diriam quem vem antes.
        for (let i = 1; i < vagas.length; i++) {
          if (vagas[i]! <= vagas[i - 1]!) vagas[i] = vagas[i - 1]! + 1;
        }
        const nova = new Map(ids.map((id, i) => [id, vagas[i]!]));
        const tarefas = s.tasks.map((t) => {
          const ordem = nova.get(t.id);
          if (ordem === undefined || ordem === t.order) return t;
          const atualizada = { ...t, order: ordem };
          // Mesma razão do `moveTask`: a ordem é de todos, não de um. Só as
          // que mudaram vão ao banco.
          void gravarTarefa(atualizada);
          return atualizada;
        });
        return { ...s, tasks: tarefas };
      });
    },

    moveTask: (id, status, targetIndex) => {
      const anterior = state.tasks.find((t) => t.id === id);
      if (status === "concluida" && anterior && anterior.status !== "concluida") {
        avisarConclusao(anterior);
      }
      setState((s) => {
        const prev = s.tasks.find((t) => t.id === id);
        if (!prev) return s;
        if (status !== prev.status && blockIfMissingProof(prev, status)) return s;
        const others = s.tasks.filter((t) => t.id !== id);
        const col = others.filter((t) => t.status === status).sort((a, b) => a.order - b.order);
        const idx = targetIndex ?? col.length;
        const nextTask: Task = comConclusao(prev.status, { ...prev, status });
        col.splice(idx, 0, nextTask);
        const ordemAntes = new Map(col.map((t) => [t.id, t.order]));
        const reordered = col.map((t, i) => ({ ...t, order: i }));
        const rest = others.filter((t) => t.status !== status);
        // A mudança de coluna vira linha da Timeline no servidor, em `salvarTarefa`.
        const tasks = [...rest, ...reordered];

        /* Mover grava a coluna inteira, não só a tarefa arrastada: soltar um
           cartão no meio empurra a ordem de todos os que estão abaixo dele.
           Gravar só a arrastada deixaria a ordem certa nesta tela e errada em
           qualquer outra máquina. */
        /* …mas só as que de fato mudaram de número (e a arrastada, que muda
           de coluna). Gravar a coluna toda era uma ida ao banco por cartão a
           cada arraste. */
        for (const t of reordered) {
          if (t.id === id || ordemAntes.get(t.id) !== t.order) void gravarTarefa(t);
        }

        const base: Persisted = { ...s, tasks };
        if (status === "concluida" && prev.status !== "concluida") {
          const updated = tasks.find((t) => t.id === id)!;
          return handleCompletionSideEffects(base, prev, updated);
        }
        return base;
      });
    },

    addComment: (taskId, text, attachments) => {
      if (!text.trim() && !(attachments && attachments.length)) return;
      /* Fora do `setState`, pelo mesmo motivo de `createTask`: dentro da
         função de atualização, que o React pode repetir, cada repetição
         gravava o comentário de novo no banco. */
      if (!tarefasAgoraRef.current.some((x) => x.id === taskId)) return;
      // UUID: o comentário é dono de anexo em `gestor.anexos`, e aquela
      // coluna é `uniqueidentifier`.
      const c = {
        id: crypto.randomUUID(),
        userId: currentUser.id,
        text: text.trim(),
        at: nowIso(),
        attachments: attachments && attachments.length ? attachments : undefined,
      };

      /* O comentário vai ao banco por função própria, e não junto com a
         tarefa. O motivo é a autoria: `comentarNaTarefa` grava o autor a
         partir da SESSÃO de quem escreveu. Se ele viajasse dentro de
         `salvarTarefa`, o autor seria quem salvou a tarefa por último — e um
         comentário assinado pela pessoa errada é pior que comentário nenhum.

         Não há linha "comentou" no histórico: a Timeline mostra o próprio
         comentário, e a linha extra fazia cada um aparecer duas vezes. */
      if (ehGuid(taskId)) {
        void (async () => {
          try {
            const api = await import("@/lib/tarefa-satelites.functions");
            const gravado = await api.comentarNaTarefa({
              data: {
                tarefaId: taskId,
                texto: c.text,
                comAnexo: (c.attachments?.length ?? 0) > 0,
              },
            });

            /* O anexo do comentário sobe AQUI, e só aqui é possível.
               Ele precisa do id de banco do comentário como dono, e esse id
               nasce no INSERT acima — o `crypto.randomUUID()` de cima é o da
               cópia em tela, e não é o que a tabela guardou. Enquanto isto
               não existia, o arquivo escolhido no painel virava base64 no
               estado e nunca saía desta máquina.

               Trocamos também o id local pelo do banco: sem isso, reabrir a
               tarefa traria o mesmo comentário duas vezes — o do banco e o
               fantasma local. */
            const arquivos = c.attachments ?? [];
            const enviados = arquivos.length
              ? await (
                  await import("@/lib/anexo-upload")
                ).subirAnexos("comentario", gravado.id, arquivos)
              : [];
            if (enviados.some((x) => /^(audio|video)\//.test(x.type))) {
              void import("@/components/midia-no-cartao").then((m) =>
                m.renovarMidiaDaTarefa(taskId),
              );
            }

            setState((s2) => ({
              ...s2,
              tasks: s2.tasks.map((t2) =>
                t2.id !== taskId
                  ? t2
                  : {
                      ...t2,
                      comments: t2.comments.map((x) =>
                        x.id === c.id
                          ? {
                              ...x,
                              id: gravado.id,
                              at: gravado.at,
                              attachments: enviados.length ? enviados : undefined,
                            }
                          : x,
                      ),
                    },
              ),
            }));
          } catch (e) {
            console.warn("[fluxo] comentário não gravou:", (e as Error)?.message);
            // Avisa: o comentário (e o recado de voz junto) não chegou ao servidor.
            toast.error("O comentário não foi salvo", {
              description: "Confira a conexão e tente comentar de novo.",
            });
          }
        })();
      }

      /* O aviso do comentário vai junto com o comentário, no servidor.
         A lista de quem precisa saber — responsável, quem pediu a tarefa e
         quem está mencionado — sai da tarefa gravada, não da cópia em tela:
         uma menção acrescentada por outra pessoa hoje de manhã existe lá e
         pode não existir aqui. */
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((x) => (x.id === taskId ? { ...x, comments: [...x.comments, c] } : x)),
      }));
    },

    addTaskAttachments: (taskId, atts) => {
      if (!atts.length) return;
      // O "anexou" da Timeline é escrito pelo servidor, ao receber o arquivo.
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) =>
          t.id === taskId ? { ...t, attachments: [...(t.attachments ?? []), ...atts] } : t,
        ),
      }));
    },

    removeTaskAttachment: (taskId, attId) => {
      /* Concluída com comprovante obrigatório: o último anexo é a prova de que
         ela foi feita, e tirá-lo deixava uma tarefa concluída sem prova. Trocar
         de arquivo continua possível — anexa o novo, tira o antigo. */
      const alvo = state.tasks.find((t) => t.id === taskId);
      if (alvo?.status === "concluida" && removeriaOComprovante(alvo, attId)) {
        toast.error("Este anexo é o comprovante da tarefa", {
          description: "Anexe o arquivo certo antes de remover este, ou reabra a tarefa.",
        });
        return;
      }
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) =>
          t.id === taskId
            ? { ...t, attachments: (t.attachments ?? []).filter((a) => a.id !== attId) }
            : t,
        ),
      }));
      /* Some do banco e do Blob também. Antes saía só da lista em memória: o
         anexo voltava no recarregamento e o arquivo ficava no contêiner para
         sempre. `ehGuid` porque anexo antigo, do tempo em que ficava em base64
         no navegador, tem id local (`att-...`) e não existe no banco. */
      if (ehGuid(attId)) {
        void import("@/lib/anexo.functions")
          .then((api) => api.removerAnexo({ data: { id: attId } }))
          // O servidor registrou "removeu o anexo" na Timeline.
          .then(() => avisarHistoricoMudou(taskId))
          .catch((e) => console.warn("[fluxo] anexo não removido:", (e as Error)?.message));
      }
    },

    /* As três ações abaixo agendam a gravação além de mexer na store.
       Antes só mexiam na store, e o item nunca chegava ao banco por conta
       própria — ver a nota em `agendarGravacao`. O agendamento sai de dentro do
       `setState` pelo mesmo motivo de `updateTask`: é aqui que existe a tarefa
       JÁ com a mudança aplicada, e `gravarTarefa` precisa do objeto inteiro. */
    addChecklistItem: (taskId, text) => {
      if (!text.trim()) return;
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) => {
          if (t.id !== taskId) return t;
          // O "adicionou" da Timeline sai do servidor, comparando a lista gravada.
          const proxima = {
            ...t,
            checklist: [...t.checklist, { id: rid("ck"), text: text.trim(), done: false }],
          };
          agendarGravacao(proxima);
          return proxima;
        }),
      }));
    },

    toggleChecklistItem: (taskId, itemId) => {
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const proxima = {
            ...t,
            checklist: t.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c)),
          };
          agendarGravacao(proxima);
          return proxima;
        }),
      }));
    },

    removeChecklistItem: (taskId, itemId) => {
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const proxima = { ...t, checklist: t.checklist.filter((c) => c.id !== itemId) };
          agendarGravacao(proxima);
          return proxima;
        }),
      }));
    },

    createUser: (u) => {
      setState((s) => {
        const id = rid("u");
        const user: User = { ...u, id, score: 0, streak: 0 };
        return { ...s, users: [...s.users, user] };
      });
    },

    updateUser: (id, patch) => {
      setState((s) => ({
        ...s,
        users: s.users.map((u) => (u.id === id ? { ...u, ...patch } : u)),
      }));
    },

    updateCurrentUser: (patch) => {
      setState((s) => ({
        ...s,
        users: s.users.map((u) => (u.id === s.currentUserId ? { ...u, ...patch } : u)),
      }));
    },

    /* O quadro mudou desde que você entrou.
       Buscá-lo só no login deixava quem entrou depois invisível até a próxima
       entrada — e o caso real é pior do que parece: a pessoa nova manda uma
       mensagem, e ela chega de um remetente que a tela não sabe nomear. */
    recarregarPessoas: async () => {
      const { listarPessoas } = await import("@/lib/perfil.functions");
      const { pessoas } = await listarPessoas();
      setState((s) => mesclarQuadro(s, pessoas));
    },

    /* Projetos são lidos no login e não entram na sincronização (ver a nota
       em `sincronizar`). Quem é incluído num projeto depois de entrar recebe
       o aviso, clica — e o projeto não estava na lista. Esta releitura sai
       quando chega um aviso de projeto.

       O que já está na tela e o banco ainda não tem continua: o projeto
       recém-criado cuja gravação está na fila, a foto ainda subindo. */
    recarregarProjetos: async () => {
      const { listarProjetos } = await import("@/lib/projetos.functions");
      const { projetos } = await listarProjetos();
      setState((s) => {
        const locais = new Map(s.projects.map((p) => [p.id.toLowerCase(), p]));
        const doBanco = projetos.map((p) => {
          const local = locais.get(p.id.toLowerCase());
          const projeto = paraProjeto(p);
          return local
            ? {
                ...projeto,
                attachments: local.attachments,
                photoUrl: local.photoUrl?.startsWith("data:") ? local.photoUrl : projeto.photoUrl,
              }
            : projeto;
        });
        const vistos = new Set(projetos.map((p) => p.id.toLowerCase()));
        return {
          ...s,
          projects: [...doBanco, ...s.projects.filter((p) => !vistos.has(p.id.toLowerCase()))],
        };
      });
    },

    sincronizarAvisos: async () => {
      const { listarNotificacoes } = await import("@/lib/notificacoes.functions");
      const { notificacoes } = await listarNotificacoes();
      /* Aviso novo de algo que mexe nas tarefas (atribuída, menção, prazo,
         concluída, projeto): pede a releitura completa na hora. É isso que
         permite a lista completa rodar só a cada 5 minutos (14/10/2026: o
         minuto fixo somava 15 mil leituras completas por dia e estourava o
         banco) sem a tarefa nova demorar a aparecer. */
      // A primeira leitura só aprende o que já existe: o login trouxe tudo.
      const mexeuNasTarefas =
        avisosConhecidos !== null &&
        notificacoes.some(
          (n) => !avisosConhecidos!.has(n.id) && TIPOS_QUE_MEXEM_NAS_TAREFAS.has(n.type),
        );
      avisosConhecidos = new Set(notificacoes.map((n) => n.id));
      setState((s) => ({ ...s, notifications: notificacoes }));
      if (mexeuNasTarefas && typeof window !== "undefined")
        window.dispatchEvent(new CustomEvent("fluxo:sincronizar"));
    },

    /* Tarefas, sineta e conclusões só eram lidas no login.
       Quer dizer: um supervisor criava uma tarefa para alguém e ela não
       aparecia — nem depois de horas — até a pessoa sair e entrar de novo. Do
       lado de quem recebeu, o sistema simplesmente não avisava; do lado de quem
       delegou, a tarefa estava lá, gravada, e parecia entregue.

       Estas três são exatamente as que mudam pela mão de OUTRA pessoa. Projetos,
       modelos de pack e metas também mudam, mas raramente e nunca de forma que
       exija reação imediata — ficam no login para esta consulta não engordar.

       Não é tempo real de verdade: é releitura. A diferença aparece quando duas
       pessoas mexem na mesma coisa ao mesmo tempo, e resolvê-la exige o servidor
       avisar em vez de o navegador perguntar (SSE). Isto aqui fecha a lacuna que
       machuca hoje, sem depender daquilo. */
    sincronizar: async () => {
      const inicio = Date.now();
      const [tarefas, notif, conc] = await Promise.all([
        import("@/lib/tarefas.functions"),
        import("@/lib/notificacoes.functions"),
        import("@/lib/conclusoes.functions"),
      ]);
      /* Os avisos de prazo nasciam só no login. O app fica aberto o dia
         inteiro, então a tarefa criada de manhã para hoje à tarde nunca
         ganhava o "Prazo se aproximando" — ele chegava no login do dia
         seguinte, já como atrasada. Aqui eles nascem também durante o dia, a
         cada 10 minutos no máximo; o servidor não repete aviso da mesma
         tarefa. Antes da leitura da sineta, para o aviso novo já vir nela. */
      if (inicio - avisosDePrazoGeradosEm >= AVISOS_DE_PRAZO_A_CADA_MS) {
        avisosDePrazoGeradosEm = inicio;
        await notif.gerarAvisosDePrazo().catch(() => {});
      }
      const [tf, nt, cn] = await Promise.all([
        tarefas.listarTarefas(),
        notif.listarNotificacoes(),
        conc.listarConclusoes(),
      ]);
      avisosConhecidos = new Set(nt.notificacoes.map((n) => n.id));

      setState((s) => {
        // Chave sem caixa: ver `novoId`.
        const emMemoria = new Map(s.tasks.map((t) => [t.id.toLowerCase(), t]));
        /* O que o banco ainda não confirmou fica como está nesta tela — a
           tarefa acabada de criar, a alteração no ar, a que falhou. Ver
           `tarefasSemConfirmacao`. */
        const semConfirmacao = tarefasSemConfirmacao(inicio);
        const doBanco = new Set(tf.tarefas.map((t) => t.id.toLowerCase()));
        return {
          ...s,
          tasks: [
            ...tf.tarefas.map((t) => {
              const anterior = emMemoria.get(t.id.toLowerCase());
              if (anterior && semConfirmacao.has(t.id.toLowerCase())) return anterior;
              /* Checklist, comentários e histórico não vêm nesta consulta — como
                 no login, chegariam vazios. Para uma tarefa que já foi aberta, o
                 que está na memória é mais completo que esse vazio, e
                 sobrescrever apagaria da tela o checklist de uma tarefa aberta
                 neste instante. Só os campos da própria tarefa são atualizados;
                 esses três ficam, e os anexos também: eles não vêm na consulta,
                 e sem esta linha sumiam da tarefa aberta a cada minuto — e com
                 eles o comprovante, que voltava a barrar a conclusão.
                 Etiquetas e menções vêm na consulta, e valem as do banco: são
                 mais novas que as de quando a tarefa foi aberta, e o que ainda
                 não subiu já saiu acima, em `semConfirmacao`. */
              return anterior?.satellitesLoaded
                ? {
                    ...t,
                    comments: anterior.comments,
                    checklist: anterior.checklist,
                    activity: anterior.activity,
                    attachments: anterior.attachments,
                    recurringWeekdays: anterior.recurringWeekdays,
                    satellitesLoaded: true,
                  }
                : {
                    ...t,
                    comments: [],
                    checklist: [],
                    activity: [],
                  };
            }),
            // Criadas aqui e que a consulta ainda não enxergou.
            ...s.tasks.filter(
              (t) =>
                ehGuid(t.id) &&
                semConfirmacao.has(t.id.toLowerCase()) &&
                !doBanco.has(t.id.toLowerCase()),
            ),
            // As locais que ainda não subiram continuam onde estão, como no login.
            ...s.tasks.filter((t) => !ehGuid(t.id)),
          ],
          notifications: nt.notificacoes,
          completions: cn.conclusoes,
        };
      });
    },

    deleteUser: (id) => {
      setState((s) => {
        if (s.users.length <= 1) return s;
        const remaining = s.users.filter((u) => u.id !== id);
        // reassign tasks assigned to this user to the first gerente
        const fallback = remaining.find((u) => u.role === "gerente") ?? remaining[0]!;
        const tasks = s.tasks.map((t) =>
          t.assigneeId === id ? { ...t, assigneeId: fallback.id } : t,
        );
        return {
          ...s,
          users: remaining,
          tasks,
          currentUserId: s.currentUserId === id ? fallback.id : s.currentUserId,
        };
      });
    },

    upsertMeta: (m) => {
      setState((s) => {
        const existing = s.metas.find(
          (x) =>
            x.scope === m.scope &&
            x.scopeId === m.scopeId &&
            x.period === m.period &&
            x.metric === m.metric,
        );
        if (existing) {
          return {
            ...s,
            metas: s.metas.map((x) =>
              x.id === existing.id ? { ...existing, target: m.target } : x,
            ),
          };
        }
        return { ...s, metas: [...s.metas, { ...m, id: rid("m") }] };
      });

      /* Escrita otimista: a tela já mudou acima, o banco fica sabendo agora.
         A meta é a primeira coisa do estado principal a sair do navegador — até
         hoje o alvo do setor existia só na máquina de quem o definiu, o que
         significa que ninguém mais via a meta que o gerente traçou. */
      void import("@/lib/metas.functions")
        .then((api) => api.salvarMeta({ data: m }))
        .catch((e) => console.warn("[fluxo] meta não gravou:", (e as Error)?.message));
    },

    removeMeta: (id) => {
      setState((s) => ({ ...s, metas: s.metas.filter((m) => m.id !== id) }));
      // Só remove no banco o que tem id de banco. As metas criadas antes desta
      // migração têm id do formato antigo (`m-mf3k2a-x9d1`) e existem apenas
      // no navegador — mandar esse id ao servidor daria erro de formato.
      if (/^[0-9a-f-]{36}$/i.test(id)) {
        void import("@/lib/metas.functions")
          .then((api) => api.removerMeta({ data: { id } }))
          .catch((e) => console.warn("[fluxo] meta não removeu:", (e as Error)?.message));
      }
    },

    /* Lida é estado da pessoa, não do computador.
       Sem a ida ao servidor, quem limpasse a sineta no Tauri encontraria os
       mesmos avisos por ler ao abrir o navegador — e a bolinha vermelha, que só
       vale se for confiável, viraria enfeite. A escrita é otimista: a tela
       apaga na hora, o banco fica sabendo depois. */
    markNotifRead: (id) => {
      // Só o formato novo vai ao servidor. As notificações que já estavam no
      // navegador têm `n-mf3k2a-x9d1` e não existem em `gestor.notificacoes`.
      if (ehGuid(id)) {
        void import("@/lib/notificacoes.functions")
          .then((api) => api.marcarNotificacaoLida({ data: { id } }))
          .catch((e) => console.warn("[fluxo] aviso não marcou:", (e as Error)?.message));
      }
      setState((s) => ({
        ...s,
        notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
      }));
    },

    markAllNotifsRead: () => {
      void import("@/lib/notificacoes.functions")
        .then((api) => api.marcarTodasLidas())
        .catch((e) => console.warn("[fluxo] avisos não marcaram:", (e as Error)?.message));
      setState((s) => ({
        ...s,
        notifications: s.notifications.map((n) =>
          n.userId === s.currentUserId ? { ...n, read: true } : n,
        ),
      }));
    },

    callUserToRoom: (targetUserId, roomName, roomLabel) => {
      if (targetUserId !== currentUser.id) {
        /* A contagem vai à parte da chamada, de propósito.
           Chamar alguém e registrar que você chamou são coisas diferentes: se
           a contagem falhar, a chamada continua tocando. Perder um atalho de
           conveniência não pode derrubar uma ligação. */
        void import("@/lib/contagem-chamadas.functions")
          .then((api) => api.somarChamada({ data: { sala: roomName, paraPessoaId: targetUserId } }))
          .catch(() => {});

        createRoomCall({
          data: {
            targetUserId,
            roomName,
            roomLabel,
          },
        }).catch((err) => {
          console.error("Falha ao chamar usuário", err);
        });

        /* O aviso na sineta é o rastro da chamada, e vale por si.
           `createRoomCall` faz o telefone tocar AGORA — se a pessoa estiver
           longe da mesa, some sem deixar nada. Este aviso é o que ela encontra
           quando volta. Por isso são duas gravações e não uma. */
        void import("@/lib/notificacoes.functions")
          .then((api) =>
            api.avisar({
              data: {
                paraPessoaId: targetUserId,
                tipo: "mencao",
                // Sem o nome aqui: a sineta o coloca na frente, a partir de
                // `de_pessoa_id`, e sempre com o nome atual da pessoa.
                titulo: "está te chamando",
                descricao: `Toque para entrar agora na sala ${roomLabel}`,
                sala: roomName,
                tituloDaSala: roomLabel,
              },
            }),
          )
          .catch(() => {});
      }
      setState((s) => {
        if (targetUserId === s.currentUserId) return s;
        const prevCounts = s.callCounts[currentUser.id] ?? {};
        const roomMap = prevCounts[roomName] ?? {};
        const nextCallCounts = {
          ...s.callCounts,
          [currentUser.id]: {
            ...prevCounts,
            [roomName]: { ...roomMap, [targetUserId]: (roomMap[targetUserId] ?? 0) + 1 },
          },
        };
        const prevRecents = s.recentContactsByUser?.[currentUser.id] ?? [];
        const nextRecents = [
          targetUserId,
          ...prevRecents.filter((id) => id !== targetUserId),
        ].slice(0, 10);
        const recentContactsByUser = {
          ...(s.recentContactsByUser ?? {}),
          [currentUser.id]: nextRecents,
        };
        return { ...s, callCounts: nextCallCounts, recentContactsByUser };
      });
    },

    topContactsForRoom: (roomName, limit = 3) => {
      const roomMap = state.callCounts[state.currentUserId]?.[roomName] ?? {};
      return state.users
        .filter((u) => u.id !== state.currentUserId)
        .map((u) => ({ u, c: roomMap[u.id] ?? 0 }))
        .filter((x) => x.c > 0)
        .sort((a, b) => b.c - a.c)
        .slice(0, limit)
        .map((x) => x.u);
    },

    recentContactIds: state.recentContactsByUser?.[state.currentUserId] ?? [],
    recentContactUsers: (limit = 5) => {
      const ids = state.recentContactsByUser?.[state.currentUserId] ?? [];
      const out: User[] = [];
      for (const id of ids) {
        const u = state.users.find((x) => x.id === id);
        if (u && u.id !== state.currentUserId) out.push(u);
        if (out.length >= limit) break;
      }
      return out;
    },

    dismissRoomCall: (notifId) => {
      if (ehGuid(notifId)) {
        void import("@/lib/notificacoes.functions")
          .then((api) => api.marcarNotificacaoLida({ data: { id: notifId } }))
          .catch(() => {});
      }
      setState((s) => ({
        ...s,
        notifications: s.notifications.map((n) => (n.id === notifId ? { ...n, read: true } : n)),
      }));
    },

    addMissedCallNotification: (fromUserId, roomName, roomLabel) => {
      /* O registro vai ao banco na minha própria caixa — ver
         `registrarChamadaPerdida`. A janela de 60s que evita a duplicata está
         lá também, do lado que sobrevive a um recarregamento. */
      void import("@/lib/notificacoes.functions")
        .then((api) =>
          api.registrarChamadaPerdida({
            data: { deQuemChamou: fromUserId, sala: roomName, tituloDaSala: roomLabel },
          }),
        )
        .catch(() => {});

      setState((s) => {
        // A mesma janela, aqui, para o aviso aparecer sem esperar a ida e volta.
        const cutoff = Date.now() - 60_000;
        const dupe = s.notifications.some(
          (n) =>
            n.type === "chamada_perdida" &&
            n.userId === s.currentUserId &&
            n.fromUserId === fromUserId &&
            n.roomName === roomName &&
            new Date(n.at).getTime() > cutoff,
        );
        if (dupe) return s;
        const notif: Notification = {
          id: rid("n"),
          userId: s.currentUserId,
          type: "chamada_perdida",
          title: "Chamada perdida",
          desc: `Toque para retornar a ligação na sala ${roomLabel}`,
          at: nowIso(),
          roomName,
          roomLabel,
          fromUserId,
        };
        return { ...s, notifications: [notif, ...s.notifications] };
      });
    },

    canAssignTo,
    visibleUsersForAssign,

    taskDialog,
    openNewTask: (opts) =>
      setQuickCreate({ open: true, status: opts?.status, dueDate: opts?.dueDate }),
    openTask: (id) => {
      setTaskDialog({ open: true, editingId: id });
      hidratarTarefa(id);
    },
    hidratarTarefa,
    closeTaskDialog: () => setTaskDialog({ open: false }),
    quickCreate,
    openQuickCreate: (opts) =>
      setQuickCreate({
        open: true,
        status: opts?.status,
        dueDate: opts?.dueDate,
        assigneeId: opts?.assigneeId,
      }),
    closeQuickCreate: () => setQuickCreate({ open: false }),

    minutes: state.minutes ?? [],
    recarregarAtas,
    saveMinute: (m) => {
      /* UUID na ata e em cada tópico. Os tópicos chegam com `top-mf3k2a` de
         `meeting-extras`, e é aqui que viram id de banco — normalizar na
         gravação evita depender de quem chama lembrar do formato. */
      const minute: MeetingMinute = {
        ...m,
        id: m.id && ehGuid(m.id) ? m.id.toUpperCase() : novoId(),
        createdAt: nowIso(),
        createdBy: currentUser.id,
        topics: m.topics.map((t) => ({ ...t, id: ehGuid(t.id) ? t.id.toUpperCase() : novoId() })),
      };
      const versaoDaGravacao = Symbol();
      atasSemConfirmacao.current.set(minute.id.toLowerCase(), versaoDaGravacao);
      setState((s) => ({
        ...s,
        minutes: [minute, ...(s.minutes ?? []).filter((x) => x.id.toUpperCase() !== minute.id)],
      }));

      /* O par nome↔pessoa é remontado aqui.
         A tela produz dois arrays soltos: os nomes vêm do LiveKit, os ids vêm
         de decifrar a identidade de cada participante. A tabela guarda UMA
         linha por participante, com o id ao lado do nome — e é esse formato que
         responde "quem estava nesta reunião" sem depender de os dois arrays
         terem o mesmo tamanho, que eles não têm: um participante cujo nome não
         casou entra só na lista de nomes. */
      const porNome = new Map<string, string | null>();
      for (const nome of minute.participantNames) {
        if (nome && !porNome.has(nome)) porNome.set(nome, null);
      }
      for (const id of minute.participantIds) {
        const nome = state.users.find((u) => u.id === id)?.name;
        // Sem nome conhecido não há linha possível: `nome` é parte da chave.
        // Com nome diferente do exibido no LiveKit, entra uma linha própria —
        // perder isso custaria à pessoa o acesso à ata de que participou.
        if (nome) porNome.set(nome, id);
      }

      void (async () => {
        try {
          const api = await import("@/lib/atas.functions");
          await api.salvarAta({
            data: {
              id: minute.id,
              roomName: minute.roomName,
              roomLabel: minute.roomLabel,
              markdown: minute.markdown,
              participantes: [...porNome].map(([nome, pessoaId]) => ({ nome, pessoaId })),
              topicos: minute.topics.map((t) => ({ id: t.id, text: t.text, kind: t.kind })),
            },
          });
          if (atasSemConfirmacao.current.get(minute.id.toLowerCase()) === versaoDaGravacao) {
            atasSemConfirmacao.current.delete(minute.id.toLowerCase());
          }
        } catch (e) {
          console.warn("[fluxo] ata não gravou:", (e as Error)?.message);
        }
      })();

      return minute;
    },
    addMinuteTopic: (minuteId, kind, text) => {
      const texto = text.trim();
      if (!texto) return;
      const topico: MinuteTopic = { id: novoId(), kind, text: texto };
      setState((s) => ({
        ...s,
        minutes: (s.minutes ?? []).map((m) =>
          m.id === minuteId ? { ...m, topics: [...m.topics, topico] } : m,
        ),
      }));
      if (!ehGuid(minuteId)) return;
      void import("@/lib/atas.functions")
        .then((api) =>
          api.adicionarTopicoNaAta({ data: { ataId: minuteId, id: topico.id, text: texto, kind } }),
        )
        .then((r) => {
          if (!r.ok)
            toast.error("O tópico não foi gravado na ata", {
              description: "Só quem está na ata pode escrever nela.",
            });
        })
        .catch((e) => {
          console.warn("[fluxo] tópico não gravou:", (e as Error)?.message);
          toast.error("O tópico não foi gravado na ata");
        });
    },
    removeMinuteTopic: (minuteId, topicId) => {
      setState((s) => ({
        ...s,
        minutes: (s.minutes ?? []).map((m) =>
          m.id === minuteId ? { ...m, topics: m.topics.filter((t) => t.id !== topicId) } : m,
        ),
      }));
      if (!ehGuid(topicId)) return;
      void import("@/lib/atas.functions")
        .then((api) => api.apagarTopicoDaAta({ data: { id: topicId } }))
        .catch((e) => console.warn("[fluxo] tópico não apagou:", (e as Error)?.message));
    },
    setMinuteMarkdown: (minuteId, markdown) => {
      setState((s) => ({
        ...s,
        minutes: (s.minutes ?? []).map((m) => (m.id === minuteId ? { ...m, markdown } : m)),
      }));
      if (!ehGuid(minuteId)) return;
      void import("@/lib/atas.functions")
        .then((api) => api.atualizarTextoDaAta({ data: { ataId: minuteId, markdown } }))
        .catch((e) => console.warn("[fluxo] texto da ata não gravou:", (e as Error)?.message));
    },
    reactToTask: (taskId, emoji) => {
      const eu = currentUser.id;
      // Na tela já: a próxima sondagem traz a do banco, que é a mesma.
      setState((s) => ({
        ...s,
        tasks: s.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                reactions: [
                  ...(t.reactions ?? []).filter((r) => r.userId !== eu),
                  ...(emoji ? [{ userId: eu, emoji }] : []),
                ],
              }
            : t,
        ),
      }));
      if (!ehGuid(taskId)) return;
      void import("@/lib/reacoes.functions")
        .then((api) => api.reagirNaTarefa({ data: { tarefaId: taskId, emoji } }))
        .catch((e) => {
          console.warn("[fluxo] reação não gravou:", (e as Error)?.message);
          toast.error("A reação não foi gravada");
        });
    },
    deleteMinute: (id) => {
      setState((s) => ({ ...s, minutes: (s.minutes ?? []).filter((x) => x.id !== id) }));
      if (ehGuid(id)) {
        void import("@/lib/atas.functions")
          .then((api) => api.apagarAta({ data: { id } }))
          .catch((e) => console.warn("[fluxo] ata não apagou:", (e as Error)?.message));
      }
    },
    minuteTopicToTask: (minuteId, topicId) => {
      const minute = (state.minutes ?? []).find((m) => m.id === minuteId);
      const topic = minute?.topics.find((t) => t.id === topicId);
      if (!minute || !topic) return undefined;
      if (topic.taskId) return topic.taskId;
      /* UUID, e gravada. Nascia com `t-mf3k2a`, que `gravarTarefa` recusa em
         silêncio — o tópico virava uma tarefa que só existia nesta máquina, o
         que é especialmente ruim numa ata, onde o "vira tarefa" é a promessa
         de que a reunião produziu alguma coisa. */
      const newTaskId = novoId();
      setState((s) => {
        const maxOrder =
          Math.max(0, ...s.tasks.filter((x) => x.status === "pendente").map((x) => x.order)) + 1;
        const task: Task = {
          id: newTaskId,
          title: topic.text.slice(0, 140),
          description: `Gerado automaticamente da ata "${minute.roomLabel}" em ${new Date(
            minute.createdAt,
          ).toLocaleDateString("pt-BR")}.`,
          sector: currentUser.sector,
          createdBy: currentUser.id,
          assigneeId: currentUser.id,
          mentions: [],
          frequency: "diaria",
          status: "pendente",
          score: 10,
          dueDate: new Date(Date.now() + 3 * 24 * 3600e3).toISOString(),
          recurring: false,
          priority: "media",
          tags: ["ata"],
          createdAt: nowIso(),
          order: maxOrder,
          comments: [],
          checklist: [],
          // Nasce completa aqui; sem isto a etiqueta "ata" não seria gravada.
          satellitesLoaded: true,
          activity: [],
        };
        void gravarTarefa(task, `criou esta tarefa a partir da ata "${minute.roomLabel}"`);

        /* E o tópico aponta para a tarefa, no banco.
           É esse vínculo que faz a ata mostrar quantos tópicos já viraram
           tarefa, e é ele que impede o mesmo tópico de virar duas — a trava de
           verdade está no servidor, porque a ata pode estar aberta em duas
           máquinas e os dois cliques chegariam lá. */
        if (ehGuid(topicId)) {
          void import("@/lib/atas.functions")
            .then((api) =>
              api.ligarTopicoATarefa({ data: { topicoId: topicId, tarefaId: newTaskId } }),
            )
            .catch((e) => console.warn("[fluxo] tópico não ligou:", (e as Error)?.message));
        }

        const minutes = (s.minutes ?? []).map((mm) =>
          mm.id === minuteId
            ? {
                ...mm,
                topics: mm.topics.map((t) => (t.id === topicId ? { ...t, taskId: newTaskId } : t)),
              }
            : mm,
        );
        return { ...s, tasks: [task, ...s.tasks], minutes };
      });
      return newTaskId;
    },
    visibleMinutes: () =>
      (state.minutes ?? []).filter(
        (m) => m.createdBy === currentUser.id || m.participantIds.includes(currentUser.id),
      ),

    // === Projetos ===
    createProject: (p) => {
      /* O id nasce aqui e é UUID, não mais `prj-mf3k2a`.
         Duas razões: ele precisa caber em `uniqueidentifier`, e a tela precisa
         de um id AGORA — quem clica em "criar" já é levado para o projeto,
         antes de a rede responder. Gerar no cliente permite as duas coisas.
         O banco aceita o id que mandamos em vez de gerar o dele. */
      const id = novoId();
      setState((s) => ({
        ...s,
        projects: [{ ...p, id, createdAt: nowIso(), createdBy: currentUser.id }, ...s.projects],
      }));

      naFilaDoProjeto(id, () =>
        import("@/lib/projetos.functions").then((api) =>
          api.salvarProjeto({
            data: {
              id,
              name: p.name,
              description: p.description,
              status: p.status,
              ownerId: p.ownerId,
              memberIds: p.memberIds,
              sector: p.sector,
              dueDate: p.dueDate,
              color: p.color,
              photoUrl: p.photoUrl,
            },
          }),
        ),
      );

      return id;
    },
    setProjectPhoto: (id, foto) => {
      const antes = state.projects.find((p) => p.id === id)?.photoUrl;
      const antigaId = antes && /^\/api\/anexo\/([0-9a-f-]{36})$/i.exec(antes)?.[1];
      const apagarAntiga = () => {
        if (!antigaId) return;
        void import("@/lib/anexo.functions")
          .then((m) => m.removerAnexo({ data: { id: antigaId } }))
          .catch(() => {});
      };

      if (!foto) {
        store.updateProject(id, { photoUrl: undefined });
        apagarAntiga();
        return;
      }

      // Aparece já, com o próprio arquivo; o endereço do servidor entra quando subir.
      setState((s) => ({
        ...s,
        projects: s.projects.map((p) => (p.id === id ? { ...p, photoUrl: foto.dataUrl } : p)),
      }));
      void (async () => {
        try {
          const { enviarAnexo } = await import("@/lib/anexo.functions");
          const g = await enviarAnexo({
            data: {
              donoTipo: "projeto",
              donoId: id,
              nome: foto.name,
              tipoMime: foto.type,
              conteudo: foto.dataUrl,
            },
          });
          store.updateProject(id, { photoUrl: g.url });
          apagarAntiga();
        } catch (e) {
          setState((s) => ({
            ...s,
            projects: s.projects.map((p) => (p.id === id ? { ...p, photoUrl: antes } : p)),
          }));
          toast.error("Não foi possível salvar a foto do projeto", {
            description: (e as Error)?.message,
          });
        }
      })();
    },
    updateProject: (id, patch) => {
      setState((s) => {
        const atualizado = s.projects.map((p) => (p.id === id ? { ...p, ...patch } : p));

        /* A gravação precisa do projeto INTEIRO, não do trecho alterado: o
           `salvarProjeto` regrava a linha e a lista de membros de uma vez.
           Por isso ela sai daqui de dentro, onde o objeto completo existe —
           montá-la fora exigiria ler o estado de novo e correr o risco de
           pegar a versão anterior à mudança. */
        const p = atualizado.find((x) => x.id === id);
        if (p && /^[0-9a-f-]{36}$/i.test(id)) {
          naFilaDoProjeto(id, () =>
            import("@/lib/projetos.functions").then((api) =>
              api.salvarProjeto({
                data: {
                  id: p.id,
                  name: p.name,
                  description: p.description,
                  status: p.status,
                  ownerId: p.ownerId,
                  memberIds: p.memberIds,
                  sector: p.sector,
                  dueDate: p.dueDate,
                  color: p.color,
                  // Um `data:` ainda subindo não vai: o servidor só aceita o
                  // endereço de anexo, e gravaria a foto como vazia.
                  photoUrl: p.photoUrl?.startsWith("data:") ? undefined : p.photoUrl,
                },
              }),
            ),
          );
        }

        return { ...s, projects: atualizado };
      });
    },
    addProjectAttachments: (projectId, atts) => {
      if (!atts.length) return;
      setState((s) => ({
        ...s,
        projects: s.projects.map((p) =>
          p.id === projectId ? { ...p, attachments: [...(p.attachments ?? []), ...atts] } : p,
        ),
      }));
    },
    removeProjectAttachment: (projectId, attId) => {
      setState((s) => ({
        ...s,
        projects: s.projects.map((p) =>
          p.id === projectId
            ? { ...p, attachments: (p.attachments ?? []).filter((a) => a.id !== attId) }
            : p,
        ),
      }));
      // Mesma regra do anexo de tarefa: sai do banco e do Blob junto.
      if (ehGuid(attId)) {
        void import("@/lib/anexo.functions")
          .then((api) => api.removerAnexo({ data: { id: attId } }))
          .catch((e) => console.warn("[fluxo] anexo não removido:", (e as Error)?.message));
      }
    },
    deleteProject: (id) => {
      const removido = state.projects.find((p) => p.id === id);
      const subtarefas = new Set(
        state.tasks.filter((t) => mesmoId(t.projectId, id)).map((t) => t.id),
      );
      setState((s) => ({
        ...s,
        projects: s.projects.filter((p) => p.id !== id),
        // Desliga as subtarefas do projeto (elas continuam como tarefa normal)
        tasks: s.tasks.map((t) => (mesmoId(t.projectId, id) ? { ...t, projectId: undefined } : t)),
      }));

      /* O banco faz o mesmo sozinho: a chave estrangeira de `tarefas` para
         `projetos` é `ON DELETE SET NULL`, então a tarefa sobrevive ao projeto
         e fica sem ele. Os membros saem por cascata. Conferido em sys.foreign_keys,
         não suposto — se fosse NO_ACTION, este DELETE falharia. */
      if (!/^[0-9a-f-]{36}$/i.test(id)) return;

      /* Na fila do projeto: excluir logo depois de criar esperava a criação
         terminar. Fora dela, o DELETE podia chegar antes do INSERT, não achar
         nada, e o projeto nascia no banco depois de "excluído".

         E a falha agora aparece. Antes ela ia só para o console: o projeto
         sumia da tela, continuava no banco e voltava no carregamento seguinte,
         sem ninguém entender por quê. */
      naFilaDoProjeto(id, async () => {
        try {
          const api = await import("@/lib/projetos.functions");
          const { apagou } = await api.apagarProjeto({ data: { id } });
          if (apagou) return;
          // Nada apagado: ou outra pessoa já excluiu (tudo certo), ou ele continua lá.
          const { projetos } = await api.listarProjetos();
          if (projetos.some((p) => p.id.toLowerCase() === id.toLowerCase())) {
            throw new Error("o projeto continua no banco");
          }
        } catch (e) {
          console.warn("[fluxo] projeto não apagou:", (e as Error)?.message);
          if (removido) {
            setState((s) =>
              s.projects.some((p) => p.id === id)
                ? s
                : {
                    ...s,
                    projects: [removido, ...s.projects],
                    tasks: s.tasks.map((t) => (subtarefas.has(t.id) ? { ...t, projectId: id } : t)),
                  },
            );
          }
          toast.error(`Não foi possível excluir "${removido?.name ?? "o projeto"}"`, {
            description: "Ele voltou para a lista. Tente excluir de novo em instantes.",
          });
        }
      });
    },
    visibleProjects: () => {
      if (currentUser.role === "gerente") return state.projects;
      return state.projects.filter(
        (p) => p.ownerId === currentUser.id || p.memberIds.includes(currentUser.id),
      );
    },
    /* Sem caixa, como `useProjetoDaTarefa`. `novoId` resolve o que nasce daqui
       em diante; isto cobre o projeto que ficou gravado no navegador com o id
       minúsculo de antes. */
    projectTasks: (projectId) => state.tasks.filter((t) => mesmoId(t.projectId, projectId)),

    // === Pack templates ===
    createPackTemplate: (p) => {
      // UUID pelo mesmo motivo do projeto: cabe na coluna, e a tela precisa do
      // id antes de a rede responder.
      const id = novoId();
      const modelo: PackTemplate = {
        ...p,
        id,
        createdAt: nowIso(),
        createdBy: currentUser.id,
      };
      setState((s) => ({ ...s, packTemplates: [modelo, ...s.packTemplates] }));
      void gravarPack(modelo);
      return id;
    },
    updatePackTemplate: (id, patch) => {
      setState((s) => {
        const atualizados = s.packTemplates.map((p) => (p.id === id ? { ...p, ...patch } : p));

        // Como no projeto: `salvarPack` regrava o modelo E a lista de itens,
        // então precisa do objeto inteiro, que só existe aqui dentro.
        const p = atualizados.find((x) => x.id === id);
        if (p && ehGuid(id)) void gravarPack(p);

        return { ...s, packTemplates: atualizados };
      });
    },
    deletePackTemplate: (id) => {
      setState((s) => ({
        ...s,
        packTemplates: s.packTemplates.filter((p) => p.id !== id),
      }));
      // Os itens saem por cascata — conferido em sys.foreign_keys.
      if (ehGuid(id)) {
        void import("@/lib/packs.functions")
          .then((api) => api.apagarPack({ data: { id } }))
          .catch((e) => console.warn("[fluxo] modelo não apagou:", (e as Error)?.message));
      }
    },
    applyPackTemplate: (templateId, targetUserId) => {
      const tpl = state.packTemplates.find((p) => p.id === templateId);
      const target = state.users.find((u) => u.id === targetUserId);
      if (!tpl || !target) return 0;
      const end = new Date();
      end.setHours(23, 59, 0, 0);
      const dueISO = end.toISOString();
      const newTasks: Task[] = tpl.items.map((item, i) => ({
        // UUID, e gravadas logo abaixo. Nasciam com `t-mf3k2a-x9d1`, que
        // `gravarTarefa` recusa em silêncio: aplicar um pack em outra pessoa
        // enchia o quadro de quem aplicou e não chegava a ninguém — o mesmo
        // defeito que `createTask` tinha, no caminho que ninguém tinha olhado.
        id: novoId(),
        title: item.title,
        sector: target.sector,
        createdBy: currentUser.id,
        assigneeId: targetUserId,
        mentions: targetUserId !== currentUser.id ? [targetUserId] : [],
        status: "pendente",
        score: 10,
        dueDate: dueISO,
        // Compromisso do pack volta todo dia útil — ver RECORRENCIA_DO_PACK.
        ...RECORRENCIA_DO_PACK,
        priority: "media",
        tags: ["pack", `modelo:${tpl.name}`],
        createdAt: nowIso(),
        order: i,
        comments: [],
        checklist: [],
        // Nasce completa: sem isto as etiquetas do pack e a menção de quem
        // recebe não seriam gravadas — e é a menção que dispara o aviso.
        satellitesLoaded: true,
        activity: [],
        inPack: true,
        estimatedMinutes: item.estimatedMinutes,
      }));
      newTasks.forEach((t) => void gravarTarefa(t, `criou pelo modelo de pack "${tpl.name}"`));

      /* Um aviso só para o pack inteiro. As tarefas de pack não avisam uma a
         uma — a regra está no servidor, em `salvarTarefa`, olhando `no_pack`. */
      if (targetUserId !== currentUser.id) {
        void import("@/lib/notificacoes.functions")
          .then((api) =>
            api.avisar({
              data: {
                paraPessoaId: targetUserId,
                tipo: "atribuida",
                titulo: `Pack "${tpl.name}" atribuído a você`,
                descricao: `${newTasks.length} ${newTasks.length === 1 ? "tarefa" : "tarefas"} adicionadas ao seu pack de hoje`,
              },
            }),
          )
          .catch((e) => console.warn("[fluxo] aviso do pack não saiu:", (e as Error)?.message));
      }

      setState((s) => ({ ...s, tasks: [...newTasks, ...s.tasks] }));
      return newTasks.length;
    },
    transferPack: (fromUserId, toUserId) => {
      if (fromUserId === toUserId) return 0;

      /* A conta é feita FORA do `setState`.
         Estava dentro, somando numa variável de fora do updater — e o React
         chama o updater duas vezes em desenvolvimento, então a tela dizia
         "16 tarefas movidas" quando eram 8. Aqui o número é contado uma vez,
         a partir do estado atual, e é ele que a tela recebe. */
      const target = state.users.find((u) => u.id === toUserId);
      const movidas = state.tasks
        .filter((t) => t.assigneeId === fromUserId && t.inPack && t.status !== "concluida")
        /* O "transferiu para o pack de …" da Timeline é escrito pelo servidor:
           tarefa de pack que muda de dono é o pack sendo transferido. */
        .map((t) => ({
          ...t,
          assigneeId: toUserId,
          sector: target?.sector ?? t.sector,
        }));
      if (movidas.length === 0) return 0;

      // Transferir também não chegava ao banco: o pack mudava de dono só aqui.
      movidas.forEach((t) => void gravarTarefa(t));

      void import("@/lib/notificacoes.functions")
        .then((api) =>
          api.avisar({
            data: {
              paraPessoaId: toUserId,
              tipo: "atribuida",
              titulo: "Pack transferido para você",
              descricao: `${movidas.length} ${movidas.length === 1 ? "tarefa" : "tarefas"} agora ${movidas.length === 1 ? "está" : "estão"} no seu pack`,
            },
          }),
        )
        .catch((e) => console.warn("[fluxo] aviso do pack não saiu:", (e as Error)?.message));

      const porId = new Map(movidas.map((t) => [t.id, t]));
      setState((s) => ({ ...s, tasks: s.tasks.map((t) => porId.get(t.id) ?? t) }));
      return movidas.length;
    },
  };

  return <StoreCtx.Provider value={store}>{children}</StoreCtx.Provider>;
}

export function useFluxo() {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error("useFluxo must be used inside FluxoProvider");
  return ctx;
}
