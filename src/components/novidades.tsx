import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, animate, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileDown,
  FileText,
  ListChecks,
  Ribbon,
  Users,
  Zap,
  Building2,
  Cake,
  CalendarCheck,
  Captions,
  Check,
  Coffee,
  Download,
  FileSpreadsheet,
  Flame,
  Heart,
  ImageIcon,
  Loader2,
  Megaphone,
  MessageCircle,
  Mic,
  Monitor,
  Pause,
  PhoneOff,
  Play,
  Send,
  Shirt,
  Smile,
  Sparkles,
  Square,
  Timer,
  Trophy,
  Video,
  X,
  Cloud,
  Highlighter,
  ImagePlus,
  MousePointer2,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Signature,
  Type,
  ClipboardList,
  Plus,
  Truck,
  TriangleAlert,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useFluxo } from "@/lib/fluxo-store";
import { primeiroNome } from "@/integrations/iam/types";
import { carregarAvataresDe, type AvatarConfig } from "@/lib/avatar-3d";
import { sectors } from "@/lib/fluxo-types";
import { ESTILO_DO_ACENTO } from "@/components/conversor/acento";
import { BLOCOS, BLOCOS_PRONTOS } from "@/components/conversor/blocos";
import { estadoDaEstrutura, useEstrutura } from "@/lib/estrutura-cliente";
import {
  estruturaJaVista,
  haLevaParaVer,
  levasDaJanela,
  levasPendentes,
  versaoAoFechar,
} from "@/lib/novidades-levas";

/**
 * "O que mudou" — a janela de novidades que aparece UMA vez por pessoa,
 * depois do login (pedido do usuário, 08/10/2026). A pessoa vai passando as
 * telas; ao terminar ou fechar, não volta mais.
 *
 * Para a próxima leva de novidades, crie a versão e as telas dela (a que estava no ar fica
 * guardada como `TELAS_DE_<leva>`) e ensine `novidades-levas.ts` a dizer quem a vê: quem já
 * viu a versão anterior vê a nova uma vez. Desde 26/11/2026 são duas levas no ar, cada uma com a
 * sua versão: a do Gantt (para todos) e a da estrutura (só para quem tem equipe para enviar).
 *
 * O "já vi" fica no banco (`gestor.preferencias`, chave "novidades"), para
 * não reaparecer em outro computador, e numa cópia local, para não piscar
 * enquanto o servidor responde.
 *
 * As ilustrações são miniaturas da tela de verdade, desenhadas aqui — e não
 * prints: seguem o tema e a paleta de cada pessoa e não envelhecem quando a
 * tela muda de cor. Cada uma é um "vídeo" curto, como nas apresentações do
 * WhatsApp: a novidade sendo usada, com o cursor clicando (pedido de 19/10).
 * Tudo em 2D, sem WebGL — abre em qualquer computador.
 *
 * Para ver de novo sem mexer no banco: `?novidades=1` na URL.
 */
const chaveLocal = (pessoaId: string) => `fluxo:novidades:${pessoaId}`;

type Tela = {
  titulo: string;
  texto: string;
  /** Apresentada pelo avatar de alguém de um setor sorteado (leva de 06/11/2026). */
  apresenta?: boolean;
  Ilustracao: (p: { pessoaId: string }) => React.ReactElement;
  /** Quando a tela é a última, o botão principal leva para cá em vez de só fechar. */
  acao?: { rotulo: string; para: string };
};

/* A leva da RETROSPECTIVA DO ANO (02/12/2026), para TODOS: o ano de cada pessoa no CONECTA, com
   os anéis de crescimento, o avatar parabenizando e o cartão para postar no mural. */
export const TELAS_DA_RETROSPECTIVA: Tela[] = [
  {
    titulo: "Chegou a sua Retrospectiva 2026",
    texto:
      "O seu ano no CONECTA, contado pelo seu avatar: as tarefas que você concluiu, as principais entregas, o seu horário nobre, com quem mais trabalhou e o seu perfil do ano. Segure a tela para pausar, toque para avançar e, no fim, poste o seu cartão no Mural. Fica em Meu ano, no menu.",
    Ilustracao: IlustracaoRetrospectiva,
    acao: { rotulo: "Ver o meu ano", para: "/meu-ano" },
  },
];

/* A leva do GANTT (pedido do Eduardo, 05/11/2026; montada em 18/11/2026, no ar desde 19/11/2026),
   para TODOS: a visão geral e a aba do projeto, arrastar para replanejar e as dependências. Segue
   valendo para quem ainda não a viu; a da estrutura vem depois (`TELAS_DA_ESTRUTURA`). A do
   conversor ficou guardada logo abaixo (`TELAS_DO_CONVERSOR`): quem viu continua tendo visto. */
export const TELAS_DO_GANTT: Tela[] = [
  {
    titulo: "Seus projetos numa linha do tempo",
    texto:
      "Em Projetos, o botão Gantt mostra todos os projetos de uma vez, cada um com as suas tarefas embaixo, e cada projeto ganhou a aba Gantt. A linha vermelha é hoje. Veja por dia, semana ou mês e filtre por setor, pessoa, projeto, situação e período.",
    Ilustracao: IlustracaoGantt,
    apresenta: true,
  },
  {
    titulo: "Arraste para replanejar",
    texto:
      "Arraste a barra para mudar as datas, ou puxe uma das pontas para esticar só o prazo ou só o início. A barra anda de dia em dia e mostra as datas novas antes de você soltar, e o Desfazer fica à mão. Quem replaneja é quem cuida da tarefa: o responsável, quem criou, a chefia e a gerência.",
    Ilustracao: IlustracaoGanttArrastar,
    apresenta: true,
  },
  {
    titulo: "Uma tarefa espera a outra",
    texto:
      "Clique na bolinha do fim de uma tarefa e depois na bolinha do início da que vai esperar: uma seta liga as duas. Se a tarefa começar antes de a outra terminar, a barra avisa. Para tirar a ligação, clique na seta e depois no ×.",
    Ilustracao: IlustracaoGanttDependencia,
    apresenta: true,
  },
];

/* A leva do conversor de arquivos (montada em 05/11/2026, no ar em 17/11/2026), para TODOS.
   Guardada quando entrou a do Gantt (18/11/2026): quem viu continua tendo visto. A tela 3 vale
   porque tudo roda no computador da pessoa: no navegador, ou pelo Office instalado no app de mesa
   (11/11/2026). Se um dia algum bloco passar a mandar o arquivo a um servidor, o texto precisa
   mudar. */
export const TELAS_DO_CONVERSOR: Tela[] = [
  {
    titulo: "Converta arquivos sem sair do CONECTA",
    texto:
      "Segure o Ctrl por um instante e a roda de conversão aparece. Arraste o arquivo até o bloco, ou clique nele e escolha nas pastas: juntar e separar PDFs, girar páginas, comprimir PDF, PDF em imagem ou em planilha, OCR de PDF escaneado, fotos em PDF, foto do iPhone em JPG e reduzir imagem — e, no app de mesa, Word, Excel e PowerPoint em PDF e PDF em Word. Arrastou um arquivo para a janela? Passe por cima do círculo que aparece no meio da tela e a roda abre.",
    Ilustracao: IlustracaoConversor,
    apresenta: true,
  },
  {
    titulo: "Edite o PDF aqui mesmo",
    texto:
      "No bloco Editar PDF você troca o texto que já está no arquivo, escreve por cima, põe imagem e assinatura, realça, desenha e organiza as páginas. É só clicar no texto e digitar — sem instalar programa nenhum.",
    Ilustracao: IlustracaoEditorDePdf,
    apresenta: true,
  },
  {
    titulo: "Seus documentos não saem do computador",
    texto:
      "Nada de site de conversão: tudo é feito no seu próprio computador, e o arquivo não vai para a internet — nem para o servidor da empresa. Contrato, nota fiscal e holerite ficam só com você.",
    Ilustracao: IlustracaoConversorSeguro,
    apresenta: true,
  },
];

/**
 * A leva da ESTRUTURA DO DIA (montada em 10/11/2026, no ar desde 26/11/2026, quando a estrutura
 * foi liberada). É só para quem tem equipe para enviar (a mesma regra do item "Estrutura do dia" no
 * menu, `useTemEstrutura`), e a janela espera a estrutura responder (`useEstrutura().pronto`)
 * antes de decidir. Quem não tem estrutura não vê esta leva; quem ainda não viu a do Gantt vê as duas.
 */
export const TELAS_DA_ESTRUTURA: Tela[] = [
  {
    titulo: "A estrutura do dia, direto no CONECTA",
    texto:
      "Quem lidera uma equipe agora manda a estrutura por aqui: marque o status de cada pessoa e de cada veículo e envie. Vai para o mesmo sistema de apontamento do app de campo. O cartão do Início e o lembrete do Pack avisam quando o dia ainda não foi enviado.",
    Ilustracao: IlustracaoEstrutura,
    apresenta: true,
  },
  {
    titulo: "Quem sai da equipe sai de verdade",
    texto:
      "Marcou NÃO ESTÁ NA EQUIPE? Ao enviar, a pessoa ou o veículo sai da sua equipe e deixa de aparecer todo dia. O veículo continua no projeto, e a equipe que estiver com ele o puxa de volta em Adicionar. PJ e estagiário mudam de equipe pela TI.",
    Ilustracao: IlustracaoEstruturaRetirada,
    apresenta: true,
  },
];

/* A leva de 06/11/2026 (Eduardo): o que entrou desde 20/10. Cada tela é
   apresentada por alguém de um setor diferente, sorteado. Guardada quando entrou
   a do conversor: quem viu continua tendo visto. */
export const TELAS_DE_NOVEMBRO: Tela[] = [
  {
    titulo: "Equipes em 3D",
    texto:
      "Em Contatos → Equipes, escolha um time e passe avatar por avatar: todo mundo do setor com o seu boneco 3D, cargo e contato. Ótimo para conhecer quem é quem.",
    Ilustracao: IlustracaoEquipes,
    apresenta: true,
  },
  {
    titulo: "Tem ranking no Mural",
    texto:
      "O Mural agora publica o Conecta em números: o pódio de quem mais organiza o trabalho no CONECTA, com confete, do 4º ao 10º ao lado e a lista completa em PDF para você ver onde ficou.",
    Ilustracao: IlustracaoRanking,
    apresenta: true,
  },
  {
    titulo: "Vídeo no Mural",
    texto:
      "Além de fotos, agora dá para postar vídeo no Mural (até 60 MB), com player no próprio post. E o PDF anexado abre numa guia nova, para ler e baixar se quiser.",
    Ilustracao: IlustracaoVideo,
    apresenta: true,
  },
  {
    titulo: "Atrasadas sempre à vista",
    texto:
      "Em Minhas tarefas, os filtros Atrasadas e Em aberto mostram o que ficou para trás, com o selo “Atrasada há N dias”. E o número vermelho no menu só some quando zerar.",
    Ilustracao: IlustracaoAtrasadas,
    apresenta: true,
  },
  {
    titulo: "Ata em PDF",
    texto:
      "Em Atas & Planos, exporte a ata em PDF: a ata completa, o plano de ação com o andamento de cada tarefa e a transcrição da reunião. Pronta para mandar para quem não estava.",
    Ilustracao: IlustracaoAtaPdf,
    apresenta: true,
  },
  {
    titulo: "E mais",
    texto:
      "Item de checklist “só desta vez” (não volta na próxima repetição), cronômetro e rascunho de comentário que sobrevivem se o computador desligar, rostos femininos no avatar, um CONECTA mais rápido e a abertura do Novembro Azul.",
    Ilustracao: IlustracaoMaisNovembro,
    apresenta: true,
  },
];

/* A leva de 20/10/2026: avatar 3D, Mural, escritório 3D, recado de voz e
   gravação de tela, a ata nova com legenda, e o que mais entrou desde 14/10.
   Guardada (não aparece mais): quem viu continua tendo visto. */
export const TELAS_DE_20_10: Tela[] = [
  {
    titulo: "Agora você tem um avatar 3D!",
    texto:
      "Monte o seu em Configurações → Meu avatar: rosto, cabelo, roupa, acessórios — tem até o uniforme da empresa, a camisa social azul com as bandeiras do Brasil e do Paraná e a polo azul-marinho. Ele aparece no Mural, no chat e no escritório 3D.",
    Ilustracao: IlustracaoAvatar,
  },
  {
    titulo: "Chegou o Mural",
    texto:
      "O lugar das notícias da empresa: comunicados, eventos, enquetes e elogios. Os aniversários, o tempo de casa e as boas-vindas aparecem sozinhos — e quando o time inteiro fecha 100% das tarefas da semana, o Mural comemora com todo mundo abraçado.",
    Ilustracao: IlustracaoMural,
  },
  {
    titulo: "O escritório em 3D",
    texto:
      "Em Contatos → Escritório 3D você vê a empresa inteira: cada setor com as suas mesas, as gerências, a diretoria, as salas de reunião e a recepção. Quem está ausente vai tomar um café no refeitório, e quem está ocupado aparece com a mesa cheia de papel.",
    Ilustracao: IlustracaoEscritorio,
  },
  {
    titulo: "Reaja com o seu avatar",
    texto:
      "No chat, além dos emojis, a caixinha Avatar traz 12 reações animadas com o seu boneco: “você é top” com troféu, joinha, bora, pausa pro café… E dá para colocar um status com emoji e até quando ele vale — “🏖️ De férias até sexta”.",
    Ilustracao: IlustracaoReacoes,
  },
  {
    titulo: "Recado de voz e gravação de tela",
    texto:
      "Em vez de escrever um textão, grave: o microfone manda um recado de até 3 minutos e o “Gravar tela” mostra o passo a passo em até 2 minutos. Funciona no chat, nos comentários e ao criar tarefa — e o recado já toca direto no cartão da tarefa.",
    Ilustracao: IlustracaoVoz,
  },
  {
    titulo: "Reunião com legenda e ata de verdade",
    texto:
      "Ligue a Ata: o que cada um fala aparece como legenda embaixo do vídeo, e tudo é transcrito com o nome de quem falou. No fim, a ata sai pronta em Atas & Planos — resumo, decisões e próximos passos —, com a transcrição completa e o áudio de cada trecho para conferir.",
    Ilustracao: IlustracaoReuniao,
  },
  {
    titulo: "Sua ofensiva da semana",
    texto:
      "No Início, a ofensiva mostra os dias da semana em que você deu conta do recado — e o seu avatar fica feliz, preocupado ou tristinho conforme ela vai. E todo dia ele te recebe com um bom-dia.",
    Ilustracao: IlustracaoOfensiva,
  },
  {
    titulo: "Aniversário com festa",
    texto:
      "No seu aniversário, o CONECTA abre com chuva de confete, e o seu avatar usa chapéu de festa o dia todo — no Mural, no chat e no escritório 3D. O time deixa os parabéns nos comentários do seu cartão no Mural.",
    Ilustracao: IlustracaoAniversario,
  },
  {
    titulo: "E mais",
    texto:
      "Minhas tarefas exporta para Excel (até as concluídas), a reunião mostra quanto tempo durou, dá para colar imagem direto no Mural e no chat, e quem estava com a agenda travada sem conseguir salvar já consegue.",
    Ilustracao: IlustracaoMais,
  },
];

/**
 * A tela do "Meu mês", guardada para a leva do lançamento (dia 30): ele está
 * escondido até lá — ver `meu-mes-liberado.ts`.
 */
export const TELA_DO_MEU_MES: Tela = {
  titulo: "Todo dia 1º: o seu mês",
  texto:
    "No primeiro dia de cada mês, às 6:30, chega a retrospectiva do mês que passou, no estilo Spotify Wrapped: tarefas concluídas, quanto foi no prazo, o seu melhor dia, o tempo cronometrado, a sequência do pack e os agradecimentos. Dá para rever quando quiser em Meu mês.",
  Ilustracao: IlustracaoMeuMes,
};

export function Novidades() {
  const { currentUser, isAuthenticated } = useFluxo();
  const [aberta, setAberta] = useState(false);
  const [indice, setIndice] = useState(0);
  const [sentido, setSentido] = useState(1);

  /* As telas DESTA abertura: a leva do Gantt (para quem ainda não a viu) e a da estrutura (para quem
     tem equipe para enviar), escolhidas ANTES de abrir, porque os apresentadores são sorteados uma
     vez e a lista não pode mudar de tamanho com a janela aberta. A prévia mostra a da estrutura. */
  const [telas, setTelas] = useState<Tela[]>(TELAS_DA_RETROSPECTIVA);
  /* O que guardar ao fechar (`null` na prévia, que não mexe no "já vi"). */
  const aGravar = useRef<string | null>(null);
  const previaAberta = useRef(false);
  /* A decisão espera a estrutura responder: sem saber se a pessoa tem equipe, não dá para escolher
     as levas. Fica verdadeiro uma vez só (nem a falha volta atrás), então o efeito roda de novo
     uma vez, e a leitura de "tem estrutura" é a de agora (`estadoDaEstrutura`), não a da renderização. */
  const { pronto: estruturaPronta } = useEstrutura();

  /* Decide se mostra: a cópia local responde na hora; sem ela, pergunta ao
     banco — a pessoa pode ter visto em outro computador. */
  useEffect(() => {
    if (!isAuthenticated || !currentUser.id) return;
    if (new URLSearchParams(window.location.search).get("novidades") === "1") {
      if (previaAberta.current) return;
      previaAberta.current = true;
      setTelas(TELAS_DA_RETROSPECTIVA);
      aGravar.current = null;
      setIndice(0);
      setAberta(true);
      return;
    }
    if (!estruturaPronta) return;
    // Não abre por cima da própria retrospectiva; chega na próxima entrada.
    if (window.location.pathname === "/meu-ano") return;
    const e = estadoDaEstrutura();
    const tem = e.pronto && e.aberta && e.equipes.length > 0;
    let local: string | null = null;
    try {
      local = localStorage.getItem(chaveLocal(currentUser.id));
    } catch {
      /* sem armazenamento: segue para o banco */
    }
    if (!haLevaParaVer(levasDaJanela(local, tem))) return;
    let vivo = true;
    import("@/lib/perfil.functions")
      .then((m) => m.minhasPreferencias())
      .then((p) => {
        if (!vivo) return;
        const levas = levasPendentes(local, p.novidades, tem);
        if (!haLevaParaVer(levas)) {
          try {
            if (p.novidades) localStorage.setItem(chaveLocal(currentUser.id), p.novidades);
          } catch {
            /* ok */
          }
          return;
        }
        /* A retrospectiva fica por último: o botão dela leva para "Meu ano". */
        setTelas([
          ...(levas.gantt ? TELAS_DO_GANTT : []),
          ...(levas.estrutura ? TELAS_DA_ESTRUTURA : []),
          ...(levas.retrospectiva ? TELAS_DA_RETROSPECTIVA : []),
        ]);
        aGravar.current = versaoAoFechar(tem, estruturaJaVista(local, p.novidades));
        setIndice(0);
        // Um respiro depois do login, para não brigar com a tela entrando.
        window.setTimeout(() => vivo && setAberta(true), 1200);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [isAuthenticated, currentUser.id, estruturaPronta]);

  const marcarComoVista = () => {
    setAberta(false);
    const versao = aGravar.current;
    if (!versao) return;
    try {
      localStorage.setItem(chaveLocal(currentUser.id), versao);
    } catch {
      /* o banco guarda */
    }
    void import("@/lib/perfil.functions")
      .then((m) => m.salvarPreferencia({ data: { chave: "novidades", valor: versao } }))
      .catch(() => {});
  };

  const ir = (para: number) => {
    setSentido(para > indice ? 1 : -1);
    setIndice(para);
  };

  const navegar = useNavigate();
  const apresentadores = useApresentadores(aberta, telas.length);
  const ultima = indice === telas.length - 1;
  const tela = telas[indice]!;
  const nome = primeiroNome(currentUser.name);

  return (
    <DialogPrimitive.Root open={aberta} onOpenChange={(v) => !v && marcarComoVista()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[480] bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className="fixed left-1/2 top-1/2 z-[481] w-[min(92vw,36rem)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && !ultima) ir(indice + 1);
            if (e.key === "ArrowLeft" && indice > 0) ir(indice - 1);
          }}
        >
          <DialogPrimitive.Close
            className="absolute right-3 top-3 z-10 rounded-full p-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
            aria-label="Fechar novidades"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>

          {/* A ilustração, num palco com o fundo do app. */}
          <div className="relative flex h-64 items-center justify-center overflow-hidden bg-gradient-to-br from-primary/15 via-background to-secondary/60">
            <AnimatePresence mode="wait" custom={sentido}>
              <motion.div
                key={indice}
                custom={sentido}
                initial={{ opacity: 0, x: 40 * sentido }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -40 * sentido }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className="flex h-full w-full items-center justify-center"
              >
                {tela.apresenta && <ApresentadorDaTela a={apresentadores[indice]} />}
                <div className="h-full min-w-0 flex-1">
                  <tela.Ilustracao pessoaId={currentUser.id} />
                </div>
              </motion.div>
            </AnimatePresence>
            <span className="absolute left-4 top-3 rounded-full bg-card/80 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground shadow-sm">
              Novidade {indice + 1} de {telas.length}
            </span>
          </div>

          <div className="px-6 pb-5 pt-4">
            <DialogPrimitive.Title className="text-lg font-semibold tracking-tight">
              {indice === 0 && nome ? `${nome}, olha o que chegou: ${tela.titulo}` : tela.titulo}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="mt-1.5 min-h-[5.5rem] text-sm leading-relaxed text-muted-foreground">
              {tela.texto}
            </DialogPrimitive.Description>

            <div className="mt-4 flex items-center gap-3">
              {/* Os pontinhos: onde a pessoa está, e atalho para qualquer tela. */}
              <div
                className="flex items-center gap-1.5"
                role="tablist"
                aria-label="Telas de novidades"
              >
                {telas.map((t, i) => (
                  <button
                    key={t.titulo}
                    type="button"
                    role="tab"
                    aria-selected={i === indice}
                    aria-label={`Tela ${i + 1}: ${t.titulo}`}
                    onClick={() => ir(i)}
                    className={`h-2 rounded-full transition-all ${
                      i === indice ? "w-6 bg-primary" : "w-2 bg-border hover:bg-muted-foreground"
                    }`}
                  />
                ))}
              </div>
              <div className="ml-auto flex items-center gap-2">
                {indice > 0 && (
                  <button
                    type="button"
                    onClick={() => ir(indice - 1)}
                    className="inline-flex items-center gap-1 rounded-md px-3 py-2 text-sm text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                  >
                    <ArrowLeft className="h-4 w-4" /> Voltar
                  </button>
                )}
                <button
                  type="button"
                  autoFocus
                  onClick={() => {
                    if (!ultima) return ir(indice + 1);
                    marcarComoVista();
                    if (tela.acao) void navegar({ to: tela.acao.para });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition hover:brightness-110"
                >
                  {ultima ? (tela.acao?.rotulo ?? "Bora usar!") : "Próximo"}
                  {!ultima && <ArrowRight className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* ————— Ilustrações ————— */

/*
 * Cada ilustração é um "vídeo" curto, no estilo das apresentações do
 * WhatsApp: uma cena roteirizada que se repete, com um cursor clicando nas
 * coisas. O roteiro é uma lista de passos (`Passo`), cada um com a sua
 * duração e, se for o caso, para onde o cursor vai e se ele clica. A cena
 * olha para o passo atual e desenha o estado correspondente.
 *
 * Quem pediu menos movimento no sistema vê direto o último passo, parado.
 */

type Passo = {
  id: string;
  ms: number;
  /** Para onde o cursor vai (em px, dentro do palco da cena). */
  cursor?: readonly [number, number];
  /** Se o cursor clica ao chegar neste passo. */
  clica?: boolean;
};

/** Toca um roteiro em loop; para o relógio quando a cena sai da tela. */
function useRoteiro(passos: readonly Passo[]) {
  const reduz = useReducedMotion() ?? false;
  const [p, setP] = useState(0);
  useEffect(() => {
    if (reduz) return;
    const id = window.setTimeout(() => setP((v) => (v + 1) % passos.length), passos[p]!.ms);
    return () => window.clearTimeout(id);
  }, [p, reduz, passos]);

  const atual = reduz ? passos.length - 1 : p;
  const indice = (id: string) => passos.findIndex((x) => x.id === id);
  let cursor: readonly [number, number] = [0, 0];
  for (let i = atual; i >= 0; i--) {
    const c = passos[i]!.cursor;
    if (c) {
      cursor = c;
      break;
    }
  }
  return {
    p: atual,
    reduz,
    /** O roteiro já chegou (ou passou) deste passo. */
    ja: (id: string) => atual >= indice(id),
    /** O roteiro está exatamente neste passo. */
    em: (id: string) => atual === indice(id),
    cursor,
    clique: passos[atual]!.clica ? atual : null,
  };
}
type Roteiro = ReturnType<typeof useRoteiro>;

/** Conta de 1 em 1 enquanto `ativo`; volta a zero quando para. */
function useContador(ativo: boolean, cadaMs: number, max = Infinity) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!ativo) {
      setN(0);
      return;
    }
    const id = window.setInterval(() => setN((v) => Math.min(max, v + 1)), cadaMs);
    return () => window.clearInterval(id);
  }, [ativo, cadaMs, max]);
  return n;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * O palco de uma cena: ela é desenhada num tamanho fixo (para o cursor saber
 * onde clicar) e encolhe por inteiro quando a janela é estreita (celular).
 */
function Palco({ w, h, children }: { w: number; h: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [escala, setEscala] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => setEscala(Math.min(1, el.clientWidth / w, el.clientHeight / h));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h]);
  return (
    <div className="relative h-full w-full">
      <div ref={ref} className="absolute inset-x-3 bottom-2 top-8" data-palco>
        <div
          className="absolute left-1/2 top-1/2"
          style={{
            width: w,
            height: h,
            transform: `translate(-50%, -50%) scale(${escala})`,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** A moldura de uma "tela" em miniatura, ocupando o palco todo. */
const MOLDURA =
  "absolute inset-0 overflow-hidden rounded-xl border border-border bg-card shadow-2xl";

/** A setinha do mouse: anda até o alvo e, ao clicar, solta uma onda. */
function Cursor({ r }: { r: Roteiro }) {
  if (r.reduz) return null;
  const [x, y] = r.cursor;
  return (
    <motion.div
      className="pointer-events-none absolute left-0 top-0 z-40"
      initial={false}
      animate={{ x, y }}
      transition={{ duration: 0.5, ease: [0.4, 0, 0.2, 1] }}
    >
      <AnimatePresence>
        {r.clique !== null && (
          <motion.span
            key={r.clique}
            className="absolute -left-3.5 -top-3.5 h-7 w-7 rounded-full border-2 border-primary bg-primary/25"
            initial={{ scale: 0.2, opacity: 1 }}
            animate={{ scale: 1.5, opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: "easeOut" }}
          />
        )}
      </AnimatePresence>
      <motion.svg
        key={`s${r.clique ?? "x"}`}
        width="17"
        height="23"
        viewBox="0 0 17 23"
        className="relative drop-shadow-[0_2px_3px_rgba(0,0,0,0.35)]"
        style={{ transformOrigin: "0 0" }}
        animate={r.clique !== null ? { scale: [1, 0.78, 1] } : { scale: 1 }}
        transition={{ duration: 0.3 }}
      >
        <path
          d="M1 1 L1 18 L5.3 14 L8.4 21 L11.2 19.8 L8.2 13 L14 13 Z"
          fill="#fff"
          stroke="#111"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </motion.svg>
    </motion.div>
  );
}

/** Letrinhas aparecendo, como alguém digitando. */
function Digitando({ texto, cadaMs = 55 }: { texto: string; cadaMs?: number }) {
  const reduz = useReducedMotion() ?? false;
  const letras = Array.from(texto);
  const n = useContador(!reduz, cadaMs, letras.length);
  return <>{reduz ? texto : letras.slice(0, n).join("")}</>;
}

/** Um número que sobe do zero até o alvo. */
function NumeroSobe({
  alvo,
  dur = 1.1,
  sufixo = "",
}: {
  alvo: number;
  dur?: number;
  sufixo?: string;
}) {
  const reduz = useReducedMotion() ?? false;
  const [v, setV] = useState(reduz ? alvo : 0);
  useEffect(() => {
    if (reduz) {
      setV(alvo);
      return;
    }
    const c = animate(0, alvo, {
      duration: dur,
      ease: "easeOut",
      onUpdate: (x) => setV(Math.round(x)),
    });
    return () => c.stop();
  }, [alvo, dur, reduz]);
  return (
    <>
      {v}
      {sufixo}
    </>
  );
}

const CORES_FESTA = ["#f43f5e", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ec4899"];

/** Um estouro de confete saindo do centro do elemento pai. */
function Estouro({ n = 14, raio = 70 }: { n?: number; raio?: number }) {
  return (
    <span className="pointer-events-none absolute left-1/2 top-1/2">
      {Array.from({ length: n }, (_, i) => {
        const ang = (i / n) * Math.PI * 2 + (i % 3) * 0.2;
        const dist = raio * (0.6 + ((i * 7) % 5) / 10);
        return (
          <motion.span
            key={i}
            className="absolute h-2 w-1.5 rounded-sm"
            style={{ background: CORES_FESTA[i % CORES_FESTA.length] }}
            initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
            animate={{
              x: Math.cos(ang) * dist,
              y: Math.sin(ang) * dist + 20,
              opacity: 0,
              rotate: 280,
            }}
            transition={{ duration: 1.1, ease: "easeOut" }}
          />
        );
      })}
    </span>
  );
}

/* ————— O bonequinho de blocos (o mesmo jeitão dos avatares do app) ————— */

type Humor = "feliz" | "preocupado" | "triste";
type Visual = {
  pele?: string;
  cabelo?: string;
  estilo?: "curto" | "topete" | "longo";
  camisa?: string;
  roupa?: "camiseta" | "social" | "polo";
  calca?: string;
  oculos?: boolean;
  festa?: boolean;
  humor?: Humor;
};

function Boneco({ alto, className = "", ...v }: Visual & { alto: number; className?: string }) {
  const {
    pele = "#f1c27d",
    cabelo = "#5b3a29",
    estilo = "curto",
    camisa = "#9ca3af",
    roupa = "camiseta",
    calca = "#334155",
    oculos = false,
    festa = false,
    humor = "feliz",
  } = v;
  return (
    <svg
      viewBox="0 -18 60 118"
      width={(alto * 60) / 118}
      height={alto}
      className={className}
      aria-hidden
    >
      {/* pernas e sapatos */}
      <rect x="18" y="68" width="11" height="26" rx="1.5" fill={calca} />
      <rect x="31" y="68" width="11" height="26" rx="1.5" fill={calca} />
      <rect x="17" y="92" width="12.5" height="6" rx="2" fill="#1f2937" />
      <rect x="30.5" y="92" width="12.5" height="6" rx="2" fill="#1f2937" />
      {/* braços e mãos */}
      <rect x="6" y="39" width="10" height="24" rx="2" fill={camisa} />
      <rect x="44" y="39" width="10" height="24" rx="2" fill={camisa} />
      <rect x="6.5" y="61" width="9" height="7" rx="2" fill={pele} />
      <rect x="44.5" y="61" width="9" height="7" rx="2" fill={pele} />
      {/* tronco */}
      <rect x="16" y="37" width="28" height="33" rx="2.5" fill={camisa} />
      {roupa === "camiseta" && <path d="M25 37 Q30 42.5 35 37 Z" fill={pele} />}
      {roupa === "social" && (
        <>
          <path d="M22.5 37 L30 44 L30 37 Z M37.5 37 L30 44 L30 37 Z" fill="#fff" opacity="0.92" />
          <line x1="30" y1="44" x2="30" y2="69" stroke="#2b8fd1" strokeWidth="0.9" />
          {/* as bandeiras do Brasil e do Paraná, no peito */}
          <rect x="19" y="47" width="7" height="4.6" rx="0.5" fill="#16a34a" />
          <path d="M22.5 47.7 L25.3 49.3 L22.5 50.9 L19.7 49.3 Z" fill="#facc15" />
          <circle cx="22.5" cy="49.3" r="0.9" fill="#1e3a8a" />
          <rect x="34" y="47" width="7" height="4.6" rx="0.5" fill="#16a34a" />
          <rect x="35.6" y="47.9" width="3.8" height="2.8" fill="#fff" />
        </>
      )}
      {roupa === "polo" && (
        <>
          <path d="M21.5 37 L30 42.5 L38.5 37 L36 35.5 L24 35.5 Z" fill="#33497a" />
          <rect x="29.2" y="40" width="1.6" height="9" fill="#e5e7eb" opacity="0.55" />
          <circle cx="30" cy="43" r="0.8" fill="#fff" />
          <circle cx="30" cy="46.5" r="0.8" fill="#fff" />
        </>
      )}
      {/* cabeça */}
      <rect x="17" y="8" width="26" height="28" rx="5" fill={pele} />
      {/* cabelo */}
      <g fill={cabelo}>
        {estilo === "longo" ? (
          <>
            <rect x="15" y="5" width="30" height="9" rx="4.5" />
            <rect x="14" y="9" width="5.5" height="31" rx="2" />
            <rect x="40.5" y="9" width="5.5" height="31" rx="2" />
          </>
        ) : (
          <>
            <rect x="16" y="5" width="28" height="8" rx="4" />
            <rect x="16" y="9" width="3.2" height="9" rx="1" />
            <rect x="40.8" y="9" width="3.2" height="9" rx="1" />
            {estilo === "topete" && <path d="M18 9 Q21 -2 33 1.5 Q42 4 42.5 9 Z" />}
          </>
        )}
      </g>
      {/* sobrancelhas de quem está preocupado ou tristinho */}
      {humor !== "feliz" && (
        <g stroke="#3f2a1d" strokeWidth="1.3" strokeLinecap="round">
          <line x1="21.5" y1={humor === "triste" ? 16.5 : 15.5} x2="26.5" y2="14" />
          <line x1="33.5" y1="14" x2="38.5" y2={humor === "triste" ? 16.5 : 15.5} />
        </g>
      )}
      {/* olhos */}
      <rect x="22.5" y="18" width="3.6" height="4.6" rx="1.3" fill="#1f2937" />
      <rect x="33.9" y="18" width="3.6" height="4.6" rx="1.3" fill="#1f2937" />
      {humor === "feliz" && (
        <>
          <circle cx="21" cy="26.5" r="2" fill="#f87171" opacity="0.35" />
          <circle cx="39" cy="26.5" r="2" fill="#f87171" opacity="0.35" />
        </>
      )}
      {/* boca */}
      {humor === "feliz" && <path d="M24.5 27 Q30 33.5 35.5 27 Z" fill="#7f1d1d" />}
      {humor === "preocupado" && (
        <path
          d="M25 30 Q27.5 28 30 30 Q32.5 32 35 30"
          stroke="#7f1d1d"
          strokeWidth="1.5"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {humor === "triste" && (
        <path
          d="M25 31.5 Q30 26.5 35 31.5"
          stroke="#7f1d1d"
          strokeWidth="1.6"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {/* óculos escuros */}
      {oculos && (
        <g>
          <rect x="20" y="16.5" width="9" height="7" rx="2" fill="#111827" />
          <rect x="31" y="16.5" width="9" height="7" rx="2" fill="#111827" />
          <rect x="28.5" y="18.5" width="3" height="1.4" fill="#111827" />
          <rect x="21.5" y="17.5" width="3" height="1.5" rx="0.7" fill="#fff" opacity="0.45" />
          <rect x="32.5" y="17.5" width="3" height="1.5" rx="0.7" fill="#fff" opacity="0.45" />
        </g>
      )}
      {/* chapéu de festa */}
      {festa && (
        <g>
          <path d="M21 8 L39 8 L30 -14 Z" fill="#ec4899" />
          <path d="M23.6 1.6 L36.4 1.6 L35 -2 L25 -2 Z" fill="#facc15" />
          <path d="M26.4 -5.2 L33.6 -5.2 L32.4 -8.2 L27.6 -8.2 Z" fill="#38bdf8" />
          <circle cx="30" cy="-14.5" r="3.2" fill="#facc15" />
        </g>
      )}
    </svg>
  );
}

/* ————— 1. Avatar: montando o boneco ————— */

const CABELOS = [
  { t: "Castanho", cor: "#5b3a29", estilo: "curto" },
  { t: "Loiro", cor: "#e2b65a", estilo: "topete" },
  { t: "Preto", cor: "#1f1f1f", estilo: "longo" },
  { t: "Ruivo", cor: "#b4532a", estilo: "curto" },
] as const;
const ROUPAS = [
  { t: "Camiseta", cor: "#9ca3af", roupa: "camiseta", d: "Camiseta básica" },
  { t: "Social", cor: "#62c0ff", roupa: "social", d: "Uniforme · social azul com as bandeiras" },
  { t: "Polo", cor: "#1f2f56", roupa: "polo", d: "Uniforme · polo azul-marinho" },
  { t: "Moletom", cor: "#16a34a", roupa: "camiseta", d: "Moletom verde" },
] as const;
const ACESSORIOS = [
  { t: "Nenhum", e: "—" },
  { t: "Óculos", e: "🕶️" },
  { t: "Boné", e: "🧢" },
  { t: "Fone", e: "🎧" },
];
const ABAS_AVATAR = ["Cabelo", "Roupa", "Acessórios"];

const ROTEIRO_AVATAR: Passo[] = [
  { id: "inicio", ms: 900, cursor: [300, 200] },
  { id: "vai-loiro", ms: 550, cursor: [261, 104] },
  { id: "loiro", ms: 850, clica: true },
  { id: "vai-roupa", ms: 500, cursor: [295, 44] },
  { id: "roupa", ms: 550, clica: true },
  { id: "vai-social", ms: 500, cursor: [261, 104] },
  { id: "social", ms: 1100, clica: true },
  { id: "vai-polo", ms: 500, cursor: [329, 104] },
  { id: "polo", ms: 1100, clica: true },
  { id: "vai-acess", ms: 500, cursor: [386, 44] },
  { id: "acess", ms: 550, clica: true },
  { id: "vai-oculos", ms: 500, cursor: [261, 104] },
  { id: "oculos", ms: 1000, clica: true },
  { id: "vai-salvar", ms: 550, cursor: [388, 191] },
  { id: "salvar", ms: 2400, clica: true },
];

function IlustracaoAvatar() {
  const r = useRoteiro(ROTEIRO_AVATAR);
  const aba = r.ja("acess") ? 2 : r.ja("roupa") ? 1 : 0;
  const iCabelo = r.ja("loiro") ? 1 : 0;
  const iRoupa = r.ja("polo") ? 2 : r.ja("social") ? 1 : 0;
  const oculos = r.ja("oculos");
  const salvo = r.ja("salvar");
  const cab = CABELOS[iCabelo]!;
  const rou = ROUPAS[iRoupa]!;
  const selecionado = [iCabelo, iRoupa, oculos ? 1 : 0][aba]!;
  const descricao =
    aba === 0
      ? `Cabelo ${cab.t.toLowerCase()}`
      : aba === 1
        ? rou.d
        : oculos
          ? "Óculos escuros"
          : "Sem acessório";

  const itens =
    aba === 0
      ? CABELOS.map((c) => ({
          t: c.t,
          el: <span className="h-6 w-6 rounded-lg shadow-inner" style={{ background: c.cor }} />,
        }))
      : aba === 1
        ? ROUPAS.map((c) => ({
            t: c.t,
            el: <Shirt className="h-6 w-6" style={{ color: c.cor, fill: c.cor }} />,
          }))
        : ACESSORIOS.map((c) => ({
            t: c.t,
            el: <span className="text-lg leading-none">{c.e}</span>,
          }));

  return (
    <Palco w={440} h={216}>
      <div className={MOLDURA}>
        {/* A prévia do boneco, que muda a cada clique. */}
        <div className="absolute inset-y-0 left-0 w-[150px] bg-gradient-to-b from-primary/20 to-primary/5">
          <span className="absolute bottom-4 left-1/2 h-3 w-20 -translate-x-1/2 rounded-full bg-black/15 blur-[2px]" />
          <div className="absolute inset-x-0 bottom-5 flex justify-center">
            <motion.div
              key={`${iCabelo}-${iRoupa}-${oculos}-${salvo}`}
              initial={{ scale: 0.9, y: 0 }}
              animate={
                salvo ? { scale: 1, y: [0, -16, 0, -8, 0] } : { scale: [0.9, 1.06, 1], y: 0 }
              }
              transition={{ duration: salvo ? 0.9 : 0.4 }}
            >
              <Boneco
                alto={170}
                cabelo={cab.cor}
                estilo={cab.estilo}
                camisa={rou.cor}
                roupa={rou.roupa}
                oculos={oculos}
                calca={iRoupa === 0 ? "#334155" : "#1e293b"}
              />
            </motion.div>
          </div>
          <AnimatePresence>
            {salvo && (
              <motion.span
                initial={{ opacity: 0, y: -8, scale: 0.8 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                className="absolute left-1/2 top-2.5 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-success px-2 py-0.5 text-[10px] font-bold text-white shadow"
              >
                <Check className="h-3 w-3" /> Salvo!
              </motion.span>
            )}
          </AnimatePresence>
          {salvo && !r.reduz && (
            <span className="absolute left-1/2 top-1/2">
              <Estouro n={18} raio={80} />
            </span>
          )}
        </div>

        {/* O editor: abas, peças e o Salvar. */}
        <div className="absolute left-[162px] top-[10px] text-[11px] font-semibold">
          Meu avatar <span className="font-normal text-muted-foreground">· Configurações</span>
        </div>
        {ABAS_AVATAR.map((t, i) => (
          <span
            key={t}
            className={`absolute top-[32px] grid h-6 w-[84px] place-items-center rounded-md text-[10px] font-semibold transition-colors ${
              aba === i
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-muted-foreground"
            }`}
            style={{ left: 162 + i * 91 }}
          >
            {t}
          </span>
        ))}
        {itens.map((it, i) => (
          <motion.span
            key={`${aba}-${it.t}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04 }}
            className={`absolute top-[70px] flex h-[68px] w-[62px] flex-col items-center justify-center gap-1.5 rounded-lg border-2 text-[9px] font-medium transition-colors ${
              selecionado === i ? "border-primary bg-primary/10" : "border-border bg-secondary/40"
            }`}
            style={{ left: 162 + i * 68 }}
          >
            {it.el}
            {it.t}
          </motion.span>
        ))}
        <AnimatePresence mode="wait">
          <motion.span
            key={descricao}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            className="absolute left-[162px] top-[148px] inline-flex items-center gap-1 text-[10px] text-muted-foreground"
          >
            <Sparkles className="h-3 w-3 text-amber-500" /> {descricao}
          </motion.span>
        </AnimatePresence>
        <span className="absolute left-[270px] top-[178px] grid h-[26px] w-[72px] place-items-center rounded-md text-[10px] text-muted-foreground">
          Cancelar
        </span>
        <span
          className={`absolute left-[348px] top-[178px] grid h-[26px] w-[80px] place-items-center rounded-md text-[11px] font-semibold shadow-sm transition-colors ${
            salvo ? "bg-success text-white" : "bg-primary text-primary-foreground"
          }`}
        >
          {salvo ? "Salvo ✓" : "Salvar"}
        </span>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— Retrospectiva do ano: os anéis crescendo e o boneco parabenizando ————— */

/** Um anel de árvore torto, o mesmo desenho dos anéis da retrospectiva. */
function anelTorto(r: number, semente: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const k = 1 + 0.03 * Math.sin(3 * a + semente * 1.7) + 0.018 * Math.sin(7 * a + semente * 0.9);
    pts.push(`${(Math.cos(a) * r * k).toFixed(2)} ${(Math.sin(a) * r * k).toFixed(2)}`);
  }
  return `M ${pts.join(" L ")} Z`;
}

const ROTEIRO_RETRO: Passo[] = [
  { id: "aneis", ms: 2600 },
  { id: "fala", ms: 2200 },
  { id: "numero", ms: 2600 },
];

function IlustracaoRetrospectiva() {
  const r = useRoteiro(ROTEIRO_RETRO);
  const aneis = [
    { r: 24, g: 7, cor: "#9FC7A8" },
    { r: 36, g: 12, cor: "#F5EFE0" },
    { r: 50, g: 14, cor: "#E3B54E" },
    { r: 61, g: 5, cor: "#F5EFE0" },
  ];
  return (
    <Palco w={420} h={216}>
      <div
        className="absolute inset-0 overflow-hidden rounded-xl shadow-2xl"
        style={{ background: "#143D31" }}
      >
        <div
          className="absolute left-4 top-3 text-[10px] font-extrabold tracking-[0.2em]"
          style={{ color: "#E3B54E" }}
        >
          ◆ RETROSPECTIVA 2026
        </div>
        <svg
          viewBox="-75 -75 150 150"
          className="absolute left-4 top-7 h-[176px] w-[176px]"
          aria-hidden
        >
          {aneis.map((a, i) => (
            <motion.path
              key={`${i}-${r.p === 0}`}
              d={anelTorto(a.r, i)}
              fill="none"
              stroke={a.cor}
              strokeWidth={a.g}
              strokeLinecap="round"
              initial={{ pathLength: r.reduz ? 1 : 0 }}
              animate={{ pathLength: 1 }}
              transition={{ delay: 0.2 + i * 0.4, duration: 0.9 }}
            />
          ))}
          <text textAnchor="middle" dy={5} fontSize={14} fontWeight={800} fill="#E3B54E">
            2026
          </text>
        </svg>
        <div className="absolute bottom-3 right-6">
          <motion.div
            animate={r.reduz ? {} : { y: [0, -6, 0] }}
            transition={{ duration: 1.2, repeat: Infinity }}
          >
            <Boneco alto={120} camisa="#62c0ff" roupa="social" cabelo="#1f1f1f" estilo="topete" />
          </motion.div>
        </div>
        <AnimatePresence>
          {r.ja("fala") && (
            <motion.div
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="absolute right-[86px] top-[34px] max-w-[150px] rounded-2xl px-3 py-2 text-[11px] font-bold leading-snug shadow-lg"
              style={{ background: "#F5EFE0", color: "#0D241C", transformOrigin: "100% 100%" }}
            >
              {r.ja("numero") ? "284 entregas! Parabéns! 🎉" : "Preparei o seu ano. Vem ver!"}
            </motion.div>
          )}
        </AnimatePresence>
        <div className="absolute left-4 right-4 top-1.5 flex gap-1" aria-hidden>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span
              key={i}
              className="h-[2px] flex-1 rounded-full"
              style={{ background: i <= r.p ? "#F5EFE0" : "#F5EFE033" }}
            />
          ))}
        </div>
      </div>
    </Palco>
  );
}

/* ————— 2. Mural: o feed vivo ————— */

const ROTEIRO_MURAL: Passo[] = [
  { id: "inicio", ms: 900, cursor: [300, 196] },
  { id: "novo", ms: 2100 },
  { id: "rola", ms: 900, cursor: [92, 99] },
  { id: "reage", ms: 1000, clica: true },
  { id: "vai-comenta", ms: 500, cursor: [150, 130] },
  { id: "digita", ms: 1600, clica: true },
  { id: "vai-envia", ms: 450, cursor: [330, 130] },
  { id: "envia", ms: 2200, clica: true },
];

function IlustracaoMural() {
  const r = useRoteiro(ROTEIRO_MURAL);
  const novo = r.ja("novo");
  const curtidas = r.ja("reage") ? 13 : 12;
  const enviado = r.ja("envia");
  return (
    <Palco w={360} h={216}>
      <div className={MOLDURA}>
        <div className="flex h-7 items-center gap-1.5 border-b border-border px-3 text-[11px] font-semibold">
          <Megaphone className="h-3.5 w-3.5 text-primary" /> Mural
          <span className="ml-auto text-[9px] font-normal text-muted-foreground">
            Tudo · Eventos · Elogios
          </span>
        </div>
        <div className="absolute inset-x-0 bottom-0 top-7 overflow-hidden">
          <motion.div
            className="flex flex-col gap-2 p-2"
            animate={{ y: r.ja("rola") ? -104 : 0 }}
            transition={{ duration: 0.7, ease: "easeInOut" }}
          >
            <AnimatePresence initial={false}>
              {novo && (
                <motion.div
                  key="time"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 96, opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 220, damping: 24 }}
                  className="relative shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-amber-200 to-yellow-100 p-2.5"
                >
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[9px] font-bold text-amber-800">
                    <Trophy className="h-2.5 w-2.5" /> Time 100%
                  </span>
                  <div className="mt-1.5 max-w-[10rem] font-display text-[13px] font-bold leading-tight text-amber-950">
                    Time de PCP bateu 100% na semana 🏆
                  </div>
                  {/* o time abraçado */}
                  <motion.div
                    className="absolute -bottom-6 right-3 flex items-end"
                    animate={r.reduz ? {} : { rotate: [-2, 2, -2] }}
                    transition={{ duration: 1.6, repeat: Infinity }}
                  >
                    <Boneco
                      alto={86}
                      camisa="#62c0ff"
                      roupa="social"
                      cabelo="#1f1f1f"
                      estilo="longo"
                    />
                    <Boneco
                      alto={92}
                      className="-ml-5"
                      camisa="#1f2f56"
                      roupa="polo"
                      cabelo="#e2b65a"
                      estilo="topete"
                    />
                    <Boneco
                      alto={86}
                      className="-ml-5"
                      camisa="#62c0ff"
                      roupa="social"
                      cabelo="#b4532a"
                    />
                  </motion.div>
                  {!r.reduz && <Estouro n={16} raio={90} />}
                </motion.div>
              )}
            </AnimatePresence>
            <div className="relative shrink-0 rounded-lg border border-border bg-card p-2 shadow-sm">
              <div className="flex h-4 items-center gap-1 text-[10px] font-bold text-pink-500">
                <Cake className="h-3 w-3" /> Aniversário
                <span className="ml-auto font-normal text-muted-foreground">hoje</span>
              </div>
              <div className="mt-1 h-4 text-[11px] font-medium">
                Renata faz aniversário hoje! 🎂
              </div>
              <div className="relative mt-2 flex h-[22px] items-center gap-1.5">
                <span className="relative inline-flex h-[22px] w-10 items-center justify-center gap-1 rounded-full bg-pink-500/10 text-[10px] font-semibold text-pink-600">
                  ❤️
                  <motion.span
                    key={curtidas}
                    initial={{ y: -6, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                  >
                    {curtidas}
                  </motion.span>
                  {r.em("reage") && (
                    <motion.span
                      className="absolute left-1 top-0 text-sm"
                      initial={{ y: 0, opacity: 1, scale: 0.8 }}
                      animate={{ y: -26, opacity: 0, scale: 1.6 }}
                      transition={{ duration: 0.9 }}
                    >
                      ❤️
                    </motion.span>
                  )}
                </span>
                <span
                  className={`inline-flex h-[22px] items-center gap-1 rounded-full border px-2.5 text-[10px] font-medium transition-colors ${
                    r.ja("reage")
                      ? "border-pink-400 text-pink-600"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  <Heart
                    className={`h-3 w-3 ${r.ja("reage") ? "fill-pink-500 text-pink-500" : ""}`}
                  />{" "}
                  Reagir
                </span>
              </div>
              <div
                className={`mt-2 flex h-6 items-center rounded-full border bg-secondary/50 pl-2.5 pr-0.5 text-[10px] transition-colors ${
                  r.ja("digita") && !enviado ? "border-primary" : "border-border"
                }`}
              >
                {r.ja("digita") && !enviado ? (
                  <span>
                    <Digitando texto="Parabéns, Renata! 🎉" />
                    <motion.span
                      className="ml-px inline-block h-3 w-px translate-y-0.5 bg-foreground"
                      animate={{ opacity: [1, 0, 1] }}
                      transition={{ duration: 0.8, repeat: Infinity }}
                    />
                  </span>
                ) : (
                  <span className="text-muted-foreground">Deixe os parabéns…</span>
                )}
                <span className="ml-auto grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Send className="h-2.5 w-2.5" />
                </span>
              </div>
              <AnimatePresence>
                {enviado && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, height: 0 }}
                    animate={{ opacity: 1, y: 0, height: "auto" }}
                    className="mt-1.5 flex items-center gap-1.5 text-[10px]"
                  >
                    <span className="grid h-4 w-4 place-items-center rounded-full bg-primary/20 text-[8px] font-bold text-primary">
                      E
                    </span>
                    <span className="font-semibold">Você</span> Parabéns, Renata! 🎉
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <div className="shrink-0 rounded-lg border border-border bg-card p-2 shadow-sm">
              <div className="flex items-center gap-1 text-[10px] font-bold text-sky-500">
                <Megaphone className="h-3 w-3" /> Comunicado
              </div>
              <div className="mt-0.5 text-[11px]">Feriado de Finados · 02/11</div>
            </div>
          </motion.div>
        </div>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 3. Escritório 3D: a planta viva ————— */

const ROTEIRO_ESCRITORIO: Passo[] = [
  { id: "inicio", ms: 900, cursor: [410, 40] },
  { id: "ausente", ms: 900 },
  { id: "anda", ms: 2300 },
  { id: "chegou", ms: 1300 },
  { id: "vai-mesa", ms: 700, cursor: [66, 150] },
  { id: "hover", ms: 2200 },
];

/** As salas na planta: posição (dentro da planta) e quem está nas mesas. */
const SALAS = [
  { t: "PCP", x: 10, y: 10, gente: ["#0ea5e9", "#10b981", "#8b5cf6", null] },
  { t: "Gerência", x: 146, y: 10, gente: ["#1f2f56"] },
  { t: "Diretoria", x: 282, y: 10, gente: ["#0f172a", "#334155"] },
  { t: "TI", x: 10, y: 104, gente: ["#f59e0b", "#06b6d4", "#6366f1"] },
  { t: "Reunião", x: 146, y: 104, gente: ["#14b8a6", "#f97316", "#ec4899"] },
] as const;

function Mesa({ cor }: { cor: string | null }) {
  return (
    <span className="relative flex w-[26px] flex-col items-center">
      {cor ? <Boneco alto={40} camisa={cor} /> : <span className="h-[40px]" />}
      <span className="-mt-4 h-2.5 w-7 rounded-sm bg-[#b98b5e] shadow-sm" />
    </span>
  );
}

function IlustracaoEscritorio() {
  const r = useRoteiro(ROTEIRO_ESCRITORIO);
  const anda = r.em("anda");
  const chegou = r.ja("chegou");
  const inicio = { left: 100, top: 22 };
  const fim = { left: 334, top: 118 };
  return (
    <Palco w={440} h={216}>
      <div
        className="absolute left-[10px] top-[12px] h-[190px] w-[420px] rounded-2xl bg-[#e9e3d8] shadow-2xl"
        style={{ transform: "perspective(900px) rotateX(18deg)", transformOrigin: "50% 50%" }}
      >
        {SALAS.map((s) => (
          <div
            key={s.t}
            className="absolute h-[78px] w-[128px] rounded-lg border-2 border-sky-200/80 bg-white/60 p-1.5"
            style={{ left: s.x, top: s.y }}
          >
            <div className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wide text-slate-600">
              <Building2 className="h-2.5 w-2.5" /> {s.t}
            </div>
            <div className="mt-0.5 flex gap-[3px]">
              {s.gente.map((c, j) => (
                <Mesa key={j} cor={c} />
              ))}
            </div>
          </div>
        ))}
        {/* o refeitório, com a mesa redonda e o café */}
        <div className="absolute left-[282px] top-[104px] h-[78px] w-[128px] rounded-lg border-2 border-amber-200 bg-amber-50/80 p-1.5">
          <div className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wide text-amber-700">
            <Coffee className="h-2.5 w-2.5" /> Refeitório
          </div>
          <span className="absolute left-[14px] top-[18px]">
            <Boneco alto={40} camisa="#84cc16" />
          </span>
          <span className="absolute left-[94px] top-[18px]">
            <Boneco alto={40} camisa="#d946ef" />
          </span>
          <span className="absolute left-[22px] top-[50px] h-5 w-[80px] rounded-[50%] bg-[#b98b5e] shadow" />
        </div>
        {/* O Gabriel: fica ausente e vai tomar um café. */}
        <motion.span
          className="absolute z-10"
          initial={false}
          animate={
            anda
              ? {
                  left: [inicio.left, 116, 300, fim.left],
                  top: [inicio.top, 74, 74, fim.top],
                }
              : chegou
                ? fim
                : inicio
          }
          transition={
            anda ? { duration: 2.1, times: [0, 0.25, 0.75, 1], ease: "linear" } : { duration: 0 }
          }
        >
          <motion.span
            className="block"
            animate={anda ? { y: [0, -2.5, 0] } : { y: 0 }}
            transition={anda ? { duration: 0.32, repeat: Infinity } : { duration: 0 }}
          >
            <Boneco alto={40} camisa="#f43f5e" cabelo="#1f1f1f" />
          </motion.span>
          <AnimatePresence>
            {r.ja("ausente") && (
              <motion.span
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="absolute left-full top-0 ml-0.5 whitespace-nowrap rounded-full bg-amber-400 px-1.5 text-[7px] font-bold text-amber-950 shadow"
              >
                {chegou ? "☕ Ausente" : "Ausente"}
              </motion.span>
            )}
          </AnimatePresence>
        </motion.span>
      </div>

      {/* Avisos por cima da planta (sem a inclinação, para ler fácil). */}
      <AnimatePresence>
        {chegou && (
          <motion.span
            key="cafe"
            initial={{ opacity: 0, y: 6, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            className="absolute right-[24px] top-[190px] z-20 inline-flex items-center gap-1 rounded-full bg-card px-2 py-1 text-[10px] font-semibold shadow-lg ring-1 ring-border"
          >
            ☕ Gabriel foi tomar um café
          </motion.span>
        )}
        {r.ja("hover") && (
          <motion.div
            key="dica"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute left-[84px] top-[150px] z-20 rounded-lg bg-card px-2 py-1 text-[10px] shadow-lg ring-1 ring-border"
          >
            <div className="font-semibold">Ana Paula · TI</div>
            <div className="flex items-center gap-1 text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-success" /> Disponível
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 4. Reações com o avatar e o status ————— */

const REACOES_AVATAR = [
  { t: "Top", e: "🏆", cor: "#f59e0b" },
  { t: "Joinha", e: "👍", cor: "#0ea5e9" },
  { t: "Bora!", e: "💪", cor: "#16a34a" },
  { t: "Café", e: "☕", cor: "#92400e" },
  { t: "Risada", e: "😂", cor: "#10b981" },
  { t: "Fogo", e: "🔥", cor: "#ef4444" },
];

const ROTEIRO_REACOES: Passo[] = [
  { id: "inicio", ms: 700, cursor: [300, 180] },
  { id: "vai-bolha", ms: 600, cursor: [120, 58] },
  { id: "vai-smile", ms: 450, cursor: [201, 57] },
  { id: "abre", ms: 650, clica: true },
  { id: "vai-avatar", ms: 450, cursor: [102, 92] },
  { id: "aba", ms: 750, clica: true },
  { id: "vai-top", ms: 450, cursor: [38, 146] },
  { id: "top", ms: 2100, clica: true },
  { id: "vai-status", ms: 650, cursor: [318, 15] },
  { id: "status", ms: 650, clica: true },
  { id: "vai-ferias", ms: 450, cursor: [300, 45] },
  { id: "ferias", ms: 2000, clica: true },
];

function IlustracaoReacoes() {
  const r = useRoteiro(ROTEIRO_REACOES);
  const popover = r.ja("abre") && !r.ja("top");
  const abaAvatar = r.ja("aba");
  const ferias = r.ja("ferias");
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        {/* cabeçalho da conversa e o status de quem está usando */}
        <div className="flex h-[30px] items-center gap-2 border-b border-border px-2.5">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-pink-400 text-[9px] font-bold text-white">
            R
          </span>
          <div className="leading-tight">
            <div className="text-[11px] font-semibold">Renata Souza</div>
            <div className="text-[8px] text-success">online</div>
          </div>
        </div>
        <motion.span
          key={ferias ? "f" : "s"}
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className={`absolute right-[10px] top-[6px] inline-flex h-[18px] items-center gap-1 rounded-full px-2 text-[10px] font-medium ${
            ferias
              ? "bg-amber-400/20 text-foreground ring-1 ring-amber-400"
              : "border border-dashed border-border text-muted-foreground"
          }`}
        >
          {ferias ? "🏖️ De férias · até sexta" : "😀 Definir status"}
        </motion.span>

        {/* a conversa */}
        <div className="absolute left-3 top-[42px] rounded-2xl rounded-tl-sm bg-secondary px-3 py-1.5 text-[11px]">
          Fechei o relatório do 820! 📊
        </div>
        <AnimatePresence>
          {r.ja("vai-smile") && !r.ja("top") && (
            <motion.span
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="absolute left-[190px] top-[46px] grid h-[22px] w-[22px] place-items-center rounded-full bg-card text-muted-foreground shadow ring-1 ring-border"
            >
              <Smile className="h-3.5 w-3.5" />
            </motion.span>
          )}
          {r.ja("top") && !r.em("top") && (
            <motion.span
              key="chip"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="absolute left-5 top-[66px] inline-flex items-center gap-0.5 rounded-full bg-card px-1.5 py-px text-[10px] shadow ring-1 ring-border"
            >
              🏆 <span className="font-semibold">1</span>
            </motion.span>
          )}
        </AnimatePresence>
        <div className="absolute right-3 top-[92px] rounded-2xl rounded-tr-sm bg-primary px-3 py-1.5 text-[11px] text-primary-foreground">
          Mandou bem, Renata!
        </div>
        <div className="absolute inset-x-3 bottom-2.5 flex h-7 items-center rounded-full border border-border px-3 text-[10px] text-muted-foreground">
          Escreva uma mensagem…
        </div>

        {/* a caixinha de reações: Emojis | Avatar */}
        <AnimatePresence>
          {popover && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="absolute left-3 top-[76px] z-10 h-[114px] w-[250px] rounded-xl border border-border bg-card shadow-2xl"
            >
              {["Emojis", "Avatar"].map((t, i) => (
                <span
                  key={t}
                  className={`absolute top-1.5 grid h-5 w-[52px] place-items-center rounded-md text-[10px] font-semibold ${
                    (i === 1) === abaAvatar
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground"
                  }`}
                  style={{ left: 8 + i * 56 }}
                >
                  {t}
                </span>
              ))}
              {abaAvatar ? (
                <div className="absolute left-2 top-[34px] flex gap-[3px]">
                  {REACOES_AVATAR.map((x, i) => (
                    <motion.span
                      key={x.t}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.04 }}
                      className={`relative flex h-[70px] w-9 flex-col items-center overflow-hidden rounded-lg pt-1 text-[8px] font-medium ${
                        r.ja("top") && i === 0
                          ? "bg-primary/20 ring-2 ring-primary"
                          : "bg-secondary"
                      }`}
                    >
                      <Boneco alto={46} camisa={x.cor} cabelo="#1f2f56" />
                      <span className="absolute right-0.5 top-0.5 text-[11px]">{x.e}</span>
                      <span className="mt-0.5">{x.t}</span>
                    </motion.span>
                  ))}
                </div>
              ) : (
                <div className="absolute left-2 top-[38px] flex gap-1.5 text-lg">
                  {["👍", "❤️", "😂", "😮", "🙏", "🎉"].map((e) => (
                    <span
                      key={e}
                      className="grid h-8 w-8 place-items-center rounded-full bg-secondary"
                    >
                      {e}
                    </span>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* o "Você é top!" por cima do chat: o boneco levanta o troféu */}
        <AnimatePresence>
          {r.em("top") && (
            <motion.div
              key="top"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ delay: 0.15 }}
              className="absolute inset-0 z-20 grid place-items-center bg-card/80 backdrop-blur-[2px]"
            >
              <div className="relative flex flex-col items-center">
                <motion.span
                  className="absolute -right-12 top-6 z-10 text-[44px] drop-shadow-lg"
                  initial={{ y: 40, scale: 0.4, opacity: 0 }}
                  animate={{
                    y: [40, -6, 0],
                    scale: [0.4, 1.15, 1],
                    opacity: 1,
                    rotate: [0, -8, 6, 0],
                  }}
                  transition={{ delay: 0.35, duration: 0.8 }}
                >
                  🏆
                </motion.span>
                <motion.span
                  initial={{ y: 12 }}
                  animate={{ y: [12, -4, 0] }}
                  transition={{ delay: 0.3, duration: 0.6 }}
                  className="mt-2"
                >
                  <Boneco
                    alto={140}
                    camisa="#62c0ff"
                    roupa="social"
                    cabelo="#5b3a29"
                    estilo="curto"
                  />
                </motion.span>
                {[0, 1, 2, 3, 4].map((i) => (
                  <motion.span
                    key={i}
                    className="absolute text-sm"
                    style={{ left: -30 + i * 28, top: 8 + (i % 2) * 18 }}
                    initial={{ scale: 0, opacity: 0 }}
                    animate={{ scale: [0, 1.2, 0], opacity: [0, 1, 0] }}
                    transition={{ delay: 0.8 + i * 0.15, duration: 0.9 }}
                  >
                    ✨
                  </motion.span>
                ))}
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 0.6, type: "spring" }}
                  className="absolute -bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-lg"
                >
                  🏆 Você é top!
                </motion.span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* o menu do status */}
        <AnimatePresence>
          {r.ja("status") && !ferias && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute right-[10px] top-[30px] z-30 w-[150px] rounded-lg border border-border bg-card p-1 shadow-2xl"
            >
              {["🏖️ De férias", "🍽️ Almoço", "🏠 Home office"].map((t, i) => (
                <div
                  key={t}
                  className={`flex h-[22px] items-center rounded-md px-2 text-[10px] ${
                    i === 0 && r.ja("vai-ferias") ? "bg-secondary font-semibold" : ""
                  }`}
                >
                  {t}
                </div>
              ))}
              <div className="mt-0.5 border-t border-border px-2 pt-1 text-[9px] text-muted-foreground">
                Vale até: <span className="font-semibold text-foreground">sexta</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 5. Recado de voz e gravação de tela ————— */

const ONDA = [
  0.35, 0.6, 0.45, 0.85, 0.55, 0.95, 0.4, 0.7, 0.5, 0.8, 0.3, 0.65, 0.9, 0.5, 0.6, 0.35,
];

const ROTEIRO_VOZ: Passo[] = [
  { id: "inicio", ms: 700, cursor: [200, 120] },
  { id: "vai-mic", ms: 550, cursor: [277, 180] },
  { id: "grava", ms: 2200, clica: true },
  { id: "para", ms: 800, clica: true },
  { id: "vai-play", ms: 600, cursor: [32, 89] },
  { id: "toca", ms: 1700, clica: true },
  { id: "vai-tela", ms: 650, cursor: [344, 180] },
  { id: "tela", ms: 1000, clica: true },
  { id: "mexe", ms: 900, cursor: [150, 64] },
  { id: "vai-parar", ms: 600, cursor: [366, 16] },
  { id: "parar", ms: 900, clica: true },
  { id: "vai-enviar", ms: 500, cursor: [274, 160] },
  { id: "enviar", ms: 2400, clica: true },
];

/** As barrinhas de um áudio gravando, mexendo de verdade. */
function OndaAoVivo() {
  const reduz = useReducedMotion() ?? false;
  return (
    <span className="flex h-4 items-center gap-[2px]">
      {ONDA.map((b, i) => (
        <motion.span
          key={i}
          className="w-[2px] rounded-full bg-white"
          style={{ height: `${b * 100}%` }}
          animate={
            reduz
              ? {}
              : { height: [`${b * 30}%`, `${b * 100}%`, `${(1 - b) * 80 + 15}%`, `${b * 30}%`] }
          }
          transition={{ duration: 0.7 + (i % 4) * 0.15, repeat: Infinity }}
        />
      ))}
    </span>
  );
}

function IlustracaoVoz() {
  const r = useRoteiro(ROTEIRO_VOZ);
  const gravandoVoz = r.em("grava");
  const temAudio = r.ja("para");
  const tocando = r.em("toca");
  const gravandoTela = r.ja("tela") && !r.ja("parar");
  const previa = r.ja("parar") && !r.ja("enviar");
  const temVideo = r.ja("enviar");
  const segVoz = useContador(gravandoVoz, 50, 42);
  const segTela = useContador(gravandoTela, 480, 5);

  return (
    <Palco w={400} h={216}>
      <div className={MOLDURA}>
        <div className="absolute left-3 top-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Minhas tarefas
        </div>
        {/* o cartão da tarefa: o recado e o vídeo ficam aqui, acima do Reagir */}
        <div className="absolute inset-x-2.5 top-[30px] h-[118px] rounded-lg border border-border bg-secondary/20 p-2.5">
          <div className="text-[12px] font-semibold leading-4">Conferir boletins do 820</div>
          <div className="text-[10px] text-muted-foreground">Hoje · Eduardo · PCP</div>
          <div className="absolute left-2.5 top-[46px] flex h-[26px] items-center gap-1.5">
            <AnimatePresence>
              {temAudio && (
                <motion.span
                  key="audio"
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 18 }}
                  className="inline-flex h-[26px] items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-2 shadow-sm"
                >
                  <span className="grid h-[22px] w-[22px] place-items-center rounded-full bg-primary text-primary-foreground">
                    {tocando ? <Pause className="h-3 w-3" /> : <Play className="ml-px h-3 w-3" />}
                  </span>
                  <span className="relative flex h-4 w-[74px] items-center gap-[2px]">
                    {ONDA.map((b, i) => (
                      <span
                        key={i}
                        className="flex-1 rounded-full bg-primary/30"
                        style={{ height: `${b * 100}%` }}
                      />
                    ))}
                    {/* a parte já tocada, pintando por cima */}
                    <motion.span
                      className="absolute inset-y-0 left-0 flex items-center gap-[2px] overflow-hidden"
                      initial={{ width: "0%" }}
                      animate={{ width: r.ja("toca") ? "100%" : "0%" }}
                      transition={tocando ? { duration: 1.6, ease: "linear" } : { duration: 0 }}
                    >
                      {ONDA.map((b, i) => (
                        <span
                          key={i}
                          className="w-[2.6px] shrink-0 rounded-full bg-primary"
                          style={{ height: `${b * 100}%` }}
                        />
                      ))}
                    </motion.span>
                  </span>
                  <span className="text-[10px] tabular-nums text-muted-foreground">0:42</span>
                </motion.span>
              )}
              {temVideo && (
                <motion.span
                  key="video"
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ type: "spring", stiffness: 260, damping: 18 }}
                  className="inline-flex h-[26px] items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-2 text-[10px] font-medium shadow-sm"
                >
                  <span className="relative grid h-[22px] w-9 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-slate-700 to-slate-900">
                    <span className="absolute left-1.5 top-1 h-0.5 w-4 rounded bg-white/30" />
                    <span className="absolute bottom-1 left-1.5 h-0.5 w-6 rounded bg-white/20" />
                    <Play className="h-2.5 w-2.5 fill-white text-white" />
                  </span>
                  <Video className="h-3 w-3" /> Vídeo · 0:05
                </motion.span>
              )}
            </AnimatePresence>
            {!temAudio && (
              <span className="text-[10px] italic text-muted-foreground">Sem anexos ainda</span>
            )}
          </div>
          <div className="absolute left-2.5 top-[86px] flex items-center gap-3 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Heart className="h-3 w-3" /> Reagir
            </span>
            <span className="inline-flex items-center gap-1">
              <MessageCircle className="h-3 w-3" /> Comentar
            </span>
          </div>
        </div>

        {/* o compositor: microfone e "Gravar tela" */}
        <div className="absolute inset-x-2.5 top-[165px] flex h-[30px] items-center gap-1.5">
          {gravandoVoz ? (
            <motion.span
              initial={{ opacity: 0, scaleX: 0.8 }}
              animate={{ opacity: 1, scaleX: 1 }}
              className="flex h-[30px] flex-1 items-center gap-2 rounded-full bg-red-500 px-3 text-[10px] font-semibold text-white shadow-lg"
            >
              <motion.span
                className="h-2 w-2 rounded-full bg-white"
                animate={{ opacity: [1, 0.2, 1] }}
                transition={{ duration: 0.9, repeat: Infinity }}
              />
              <span className="tabular-nums">{mmss(segVoz)}</span>
              <OndaAoVivo />
              <span className="ml-auto opacity-80">até 3:00</span>
            </motion.span>
          ) : (
            <span className="flex h-[30px] flex-1 items-center rounded-full border border-border px-3 text-[10px] text-muted-foreground">
              Escreva um comentário…
            </span>
          )}
          <span
            className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full transition-colors ${
              gravandoVoz ? "bg-red-600 text-white" : "bg-primary/15 text-primary"
            }`}
          >
            {gravandoVoz ? (
              <Square className="h-3 w-3 fill-white" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </span>
          <span className="inline-flex h-[30px] w-[92px] shrink-0 items-center justify-center gap-1 rounded-full border border-border text-[10px] font-medium">
            <Monitor className="h-3.5 w-3.5 text-primary" /> Gravar tela
          </span>
        </div>

        {/* gravando a tela: a moldura vermelha e a barrinha com o tempo */}
        <AnimatePresence>
          {gravandoTela && (
            <motion.span
              key="moldura"
              className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-inset ring-red-500"
              initial={{ opacity: 0 }}
              animate={{ opacity: [1, 0.5, 1] }}
              exit={{ opacity: 0, transition: { duration: 0.2 } }}
              transition={{ duration: 1.2, repeat: Infinity }}
            />
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {gravandoTela && (
          <motion.div
            key="barra"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="absolute right-3 top-[4px] z-20 flex h-6 items-center gap-2 whitespace-nowrap rounded-full bg-neutral-900 pl-2.5 ring-1 ring-white/20 pr-1 text-[10px] font-medium text-white shadow-xl"
          >
            <motion.span
              className="h-2 w-2 rounded-full bg-red-500"
              animate={{ opacity: [1, 0.2, 1] }}
              transition={{ duration: 0.9, repeat: Infinity }}
            />
            Gravando a tela
            <span className="tabular-nums text-white/80">{mmss(segTela)} / 2:00</span>
            <span className="inline-flex h-[18px] items-center gap-1 rounded-full bg-red-500 px-2 text-[9px] font-bold">
              <Square className="h-2 w-2 fill-white" /> Parar
            </span>
          </motion.div>
        )}
        {previa && (
          <motion.div
            key="previa"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-20 grid place-items-center rounded-xl bg-black/45"
          >
            <motion.div
              initial={{ scale: 0.9, y: 8 }}
              animate={{ scale: 1, y: 0 }}
              className="w-[220px] rounded-xl bg-card p-2.5 shadow-2xl"
            >
              <div className="text-[10px] font-semibold">Prévia da gravação</div>
              <div className="relative mt-1 grid h-[78px] place-items-center overflow-hidden rounded-lg bg-gradient-to-br from-slate-700 to-slate-900">
                <span className="absolute left-2 top-2 h-1.5 w-20 rounded bg-white/25" />
                <span className="absolute left-2 top-5 h-1 w-28 rounded bg-white/15" />
                <span className="absolute left-2 top-7 h-1 w-24 rounded bg-white/15" />
                <span className="grid h-8 w-8 place-items-center rounded-full bg-white/90">
                  <Play className="ml-0.5 h-4 w-4 fill-slate-900 text-slate-900" />
                </span>
                <span className="absolute bottom-1 right-1.5 text-[9px] text-white/80">0:05</span>
              </div>
              <div className="mt-2 flex justify-end gap-1.5">
                <span className="inline-flex h-6 items-center rounded-md px-2 text-[10px] text-muted-foreground">
                  Descartar
                </span>
                <span className="inline-flex h-6 items-center gap-1 rounded-md bg-primary px-2.5 text-[10px] font-semibold text-primary-foreground">
                  <Send className="h-3 w-3" /> Enviar
                </span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 6. Reunião com legenda e a ata pronta ————— */

const ROTEIRO_REUNIAO: Passo[] = [
  { id: "inicio", ms: 700, cursor: [300, 110] },
  { id: "fala1", ms: 1900 },
  { id: "fala2", ms: 1900 },
  { id: "vai-encerrar", ms: 600, cursor: [374, 193] },
  { id: "encerra", ms: 900, clica: true },
  { id: "ata", ms: 1700 },
  { id: "vai-ouvir", ms: 550, cursor: [250, 180] },
  { id: "ouve", ms: 2000, clica: true },
];

const NA_REUNIAO = [
  { nome: "Lucas", camisa: "#0ea5e9", cabelo: "#5b3a29", estilo: "curto" },
  { nome: "Ana", camisa: "#10b981", cabelo: "#1f1f1f", estilo: "longo" },
  { nome: "Você", camisa: "#1f2f56", cabelo: "#e2b65a", estilo: "topete" },
  { nome: "Paulo", camisa: "#f59e0b", cabelo: "#b4532a", estilo: "curto" },
] as const;

function IlustracaoReuniao() {
  const r = useRoteiro(ROTEIRO_REUNIAO);
  const falando = r.em("fala1") ? 0 : r.em("fala2") ? 1 : -1;
  const encerrou = r.ja("encerra");
  const legenda = r.em("fala1")
    ? { quem: "Lucas", t: "a peça da máquina 22 chega segunda." }
    : r.em("fala2")
      ? { quem: "Ana", t: "então fechamos o prêmio do 820 na quarta." }
      : null;
  return (
    <Palco w={420} h={216}>
      <div className="absolute inset-0 overflow-hidden rounded-xl bg-neutral-900 shadow-2xl">
        <motion.div
          className="absolute inset-x-2 top-2 grid h-[162px] grid-cols-2 gap-1"
          animate={{ opacity: encerrou ? 0.25 : 1 }}
        >
          {NA_REUNIAO.map((p, i) => (
            <div
              key={p.nome}
              className={`relative overflow-hidden rounded-lg bg-neutral-800 transition-shadow ${
                falando === i ? "ring-2 ring-emerald-400" : ""
              }`}
            >
              <span className="absolute left-1/2 top-[-14px] -translate-x-1/2">
                <Boneco
                  alto={120}
                  camisa={p.camisa}
                  cabelo={p.cabelo}
                  estilo={p.estilo}
                  humor="feliz"
                />
              </span>
              <span className="absolute bottom-1 left-1.5 rounded bg-black/60 px-1.5 text-[9px] text-white">
                {p.nome}
              </span>
              {falando === i && (
                <span className="absolute right-1.5 top-1.5 flex h-3 items-end gap-[2px]">
                  {[0, 1, 2].map((k) => (
                    <motion.span
                      key={k}
                      className="w-[3px] rounded-full bg-emerald-400"
                      animate={{ height: ["30%", "100%", "40%"] }}
                      transition={{ duration: 0.5, repeat: Infinity, delay: k * 0.12 }}
                    />
                  ))}
                </span>
              )}
            </div>
          ))}
        </motion.div>
        {/* a legenda ao vivo */}
        <AnimatePresence mode="wait">
          {legenda && (
            <motion.p
              key={legenda.quem}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="absolute inset-x-10 top-[134px] rounded-lg bg-black/85 px-2 py-1 text-center text-[11px] text-white"
            >
              <span className="font-semibold text-amber-300">{legenda.quem}:</span>{" "}
              <Digitando texto={legenda.t} cadaMs={30} />
            </motion.p>
          )}
        </AnimatePresence>
        {/* a barra de controles */}
        <div className="absolute inset-x-2 bottom-2 flex h-[30px] items-center gap-1.5">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-neutral-700 text-white">
            <Mic className="h-3 w-3" />
          </span>
          <span className="grid h-6 w-6 place-items-center rounded-full bg-neutral-700 text-white">
            <Video className="h-3 w-3" />
          </span>
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-neutral-800 px-2 text-[9px] font-semibold text-white">
            <motion.span
              className="h-1.5 w-1.5 rounded-full bg-red-500"
              animate={encerrou ? {} : { opacity: [1, 0.2, 1] }}
              transition={{ duration: 1, repeat: Infinity }}
            />
            <Captions className="h-3 w-3" /> Ata ligada
          </span>
          <span className="text-[10px] tabular-nums text-white/60">47:12</span>
          <span className="ml-auto inline-flex h-[26px] w-[76px] items-center justify-center gap-1 rounded-full bg-red-600 text-[10px] font-semibold text-white">
            <PhoneOff className="h-3 w-3" /> Encerrar
          </span>
        </div>
        {r.em("encerra") && (
          <div className="absolute inset-x-0 top-[70px] flex items-center justify-center gap-1.5 text-[11px] font-medium text-white">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Gerando a ata…
          </div>
        )}
      </div>
      {/* a ata pronta, com resumo, decisões e próximos passos */}
      <AnimatePresence>
        {r.ja("ata") && (
          <motion.div
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 220, damping: 22 }}
            className="absolute right-3 top-3 z-10 h-[190px] w-[220px] rounded-xl border border-border bg-card p-2.5 shadow-2xl"
          >
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-primary">
              <Captions className="h-3 w-3" /> Ata pronta
              <span className="ml-auto font-normal normal-case text-muted-foreground">
                Atas & Planos
              </span>
            </div>
            {[
              { t: "Resumo", s: "Peça da 22 e prêmio do 820" },
              { t: "Decisões", s: "Fechar o prêmio na quarta" },
              { t: "Próximos passos", s: "Lucas confirma a entrega" },
            ].map((x, i) => (
              <motion.div
                key={x.t}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.3 + i * 0.3 }}
                className="mt-1.5 flex gap-1.5"
              >
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 0.45 + i * 0.3, type: "spring" }}
                  className="mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full bg-success text-white"
                >
                  <Check className="h-2.5 w-2.5" />
                </motion.span>
                <span className="leading-tight">
                  <span className="block text-[11px] font-semibold">{x.t}</span>
                  <span className="block text-[9px] text-muted-foreground">{x.s}</span>
                </span>
              </motion.div>
            ))}
            <span
              className={`absolute inset-x-2.5 bottom-2.5 flex h-[26px] items-center gap-1.5 rounded-full border px-1 text-[10px] font-medium transition-colors ${
                r.ja("ouve") ? "border-primary bg-primary/10" : "border-border"
              }`}
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground">
                {r.ja("ouve") ? (
                  <Pause className="h-2.5 w-2.5" />
                ) : (
                  <Play className="ml-px h-2.5 w-2.5" />
                )}
              </span>
              <span className="whitespace-nowrap">Ouvir trecho</span>
              <span className="ml-auto flex h-3 items-center gap-[2px] pr-1.5">
                {ONDA.slice(0, 7).map((b, i) => (
                  <motion.span
                    key={i}
                    className="w-[2px] rounded-full bg-primary"
                    style={{ height: `${b * 100}%` }}
                    animate={
                      r.em("ouve")
                        ? { height: [`${b * 100}%`, `${(1 - b) * 70 + 25}%`, `${b * 100}%`] }
                        : {}
                    }
                    transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.05 }}
                  />
                ))}
              </span>
              <span className="pr-1.5 text-[9px] tabular-nums text-muted-foreground">0:08</span>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 7. A ofensiva da semana ————— */

const ROTEIRO_OFENSIVA: Passo[] = [
  { id: "inicio", ms: 1100 },
  { id: "d1", ms: 750 },
  { id: "d2", ms: 750 },
  { id: "d3", ms: 750 },
  { id: "d4", ms: 900 },
  { id: "fala", ms: 3000 },
];

function IlustracaoOfensiva() {
  const r = useRoteiro(ROTEIRO_OFENSIVA);
  const feitos = ["d1", "d2", "d3", "d4"].filter((d) => r.ja(d)).length;
  const humor: Humor = feitos === 0 ? "triste" : feitos < 3 ? "preocupado" : "feliz";
  const dias = ["S", "T", "Q", "Q", "S"];
  return (
    <Palco w={380} h={216}>
      <span className="absolute bottom-1 left-[40px] h-3 w-24 rounded-full bg-black/15 blur-[2px]" />
      <div className="absolute bottom-3 left-[44px]">
        <motion.div
          key={humor}
          initial={{ y: 0 }}
          animate={humor === "feliz" && !r.reduz ? { y: [0, -14, 0] } : { y: [0, -4, 0] }}
          transition={{ duration: 0.5 }}
        >
          <Boneco
            alto={196}
            humor={humor}
            camisa="#1f2f56"
            roupa="polo"
            cabelo="#5b3a29"
            estilo="topete"
          />
        </motion.div>
      </div>
      {/* o balão do bom-dia */}
      <div className="absolute left-[150px] top-[14px] min-h-[38px] w-[222px] rounded-2xl bg-card px-3 py-2 text-[12px] font-medium shadow-lg ring-1 ring-border">
        <span className="absolute -left-1.5 top-4 h-3 w-3 rotate-45 bg-card" />
        {r.ja("fala") ? (
          <Digitando texto="Bom dia! Bora fechar a semana? ☀️" cadaMs={45} />
        ) : (
          <span className="flex h-5 items-center gap-1">
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="h-1.5 w-1.5 rounded-full bg-muted-foreground"
                animate={r.reduz ? {} : { opacity: [0.3, 1, 0.3] }}
                transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }}
              />
            ))}
          </span>
        )}
      </div>
      <div className="absolute left-[150px] top-[96px] w-[222px] rounded-xl border border-border bg-card p-3 shadow-2xl">
        <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-orange-500">
          <Flame className="h-3 w-3" /> Ofensiva ·{" "}
          <motion.span key={feitos} initial={{ scale: 1.6 }} animate={{ scale: 1 }}>
            {feitos}
          </motion.span>{" "}
          {feitos === 1 ? "dia" : "dias"}
        </div>
        <div className="mt-2.5 flex justify-between">
          {dias.map((d, i) => {
            const feito = i < feitos;
            const hoje = i === 4;
            return (
              <span key={i} className="flex flex-col items-center gap-1">
                <motion.span
                  key={`${i}-${feito}`}
                  initial={feito ? { scale: 0.4 } : false}
                  animate={{ scale: 1 }}
                  transition={{ type: "spring", stiffness: 300, damping: 12 }}
                  className={`grid h-8 w-8 place-items-center rounded-full text-[10px] font-bold ${
                    feito
                      ? "bg-orange-500 text-white shadow-[0_0_12px_rgba(249,115,22,0.6)]"
                      : hoje
                        ? "bg-secondary text-foreground ring-2 ring-orange-400 ring-offset-1 ring-offset-card"
                        : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {feito ? <Flame className="h-4 w-4 fill-amber-200" /> : d}
                </motion.span>
                <span className="text-[8px] text-muted-foreground">{hoje ? "hoje" : d}</span>
              </span>
            );
          })}
        </div>
      </div>
    </Palco>
  );
}

/* ————— 8. Meu mês (estilo Wrapped) ————— */

const ROTEIRO_MES: Passo[] = [
  { id: "s0", ms: 2500 },
  { id: "s1", ms: 2500 },
  { id: "s2", ms: 2800 },
];

const STORIES = [
  { de: "from-fuchsia-600", ate: "to-violet-700", t: "tarefas concluídas" },
  { de: "from-emerald-500", ate: "to-teal-700", t: "o seu melhor dia" },
  { de: "from-orange-500", ate: "to-rose-600", t: "no prazo" },
];

function IlustracaoMeuMes() {
  const r = useRoteiro(ROTEIRO_MES);
  const s = r.p;
  const st = STORIES[s]!;
  const vizinho = (k: number) => STORIES[(k + STORIES.length) % STORIES.length]!;
  return (
    <Palco w={380} h={216}>
      {/* as histórias vizinhas, espiando dos lados */}
      <div
        className={`absolute left-[34px] top-[26px] h-[164px] w-[100px] -rotate-6 rounded-2xl bg-gradient-to-br opacity-40 blur-[1px] ${vizinho(s - 1).de} ${vizinho(s - 1).ate}`}
      />
      <div
        className={`absolute left-[246px] top-[26px] h-[164px] w-[100px] rotate-6 rounded-2xl bg-gradient-to-br opacity-40 blur-[1px] ${vizinho(s + 1).de} ${vizinho(s + 1).ate}`}
      />
      <div
        className="absolute left-[120px] top-[2px] h-[212px] w-[140px]"
        style={{ perspective: 700 }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={s}
            initial={{ rotateY: 90, opacity: 0.4 }}
            animate={{ rotateY: 0, opacity: 1 }}
            exit={{ rotateY: -90, opacity: 0.4 }}
            transition={{ duration: 0.3 }}
            className={`absolute inset-0 flex flex-col overflow-hidden rounded-2xl bg-gradient-to-br p-3 pt-5 text-white shadow-2xl ${st.de} ${st.ate}`}
          >
            <div className="text-[9px] font-semibold uppercase tracking-wider opacity-80">
              Outubro de 2026
            </div>
            {s === 0 && (
              <>
                <div className="mt-auto font-display text-5xl font-black leading-none">
                  <NumeroSobe alvo={87} dur={1.3} />
                </div>
                <div className="mt-1 text-[11px] font-semibold leading-tight">{st.t}</div>
                <div className="mt-2 flex flex-wrap gap-0.5">
                  {Array.from({ length: 12 }, (_, i) => (
                    <motion.span
                      key={i}
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.2 + i * 0.07 }}
                      className="grid h-3.5 w-3.5 place-items-center rounded-sm bg-white/25"
                    >
                      <Check className="h-2.5 w-2.5" />
                    </motion.span>
                  ))}
                </div>
              </>
            )}
            {s === 1 && (
              <>
                <div className="mt-3 flex h-[64px] items-end gap-1.5">
                  {[0.45, 1, 0.6, 0.7, 0.5].map((h, i) => (
                    <span key={i} className="flex flex-1 flex-col items-center gap-0.5">
                      <motion.span
                        className={`w-full rounded-t ${i === 1 ? "bg-white" : "bg-white/35"}`}
                        initial={{ height: 0 }}
                        animate={{ height: h * 52 }}
                        transition={{
                          delay: 0.2 + i * 0.08,
                          type: "spring",
                          stiffness: 160,
                          damping: 16,
                        }}
                      />
                      <span className="text-[8px] opacity-80">{"STQQS"[i]}</span>
                    </span>
                  ))}
                </div>
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.5 }}
                  className="mt-auto font-display text-4xl font-black leading-none"
                >
                  Terça
                </motion.div>
                <div className="mt-1 text-[11px] font-semibold leading-tight">{st.t}</div>
              </>
            )}
            {s === 2 && (
              <>
                <div className="relative mx-auto mt-2 h-[76px] w-[76px]">
                  <svg viewBox="0 0 40 40" className="h-full w-full -rotate-90">
                    <circle
                      cx="20"
                      cy="20"
                      r="16"
                      fill="none"
                      stroke="rgba(255,255,255,0.25)"
                      strokeWidth="5"
                    />
                    <motion.circle
                      cx="20"
                      cy="20"
                      r="16"
                      fill="none"
                      stroke="#fff"
                      strokeWidth="5"
                      strokeLinecap="round"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 0.94 }}
                      transition={{ duration: 1.3, ease: "easeOut" }}
                    />
                  </svg>
                  <Check className="absolute inset-0 m-auto h-6 w-6" />
                </div>
                <div className="mt-auto font-display text-5xl font-black leading-none">
                  <NumeroSobe alvo={94} dur={1.3} sufixo="%" />
                </div>
                <div className="mt-1 text-[11px] font-semibold leading-tight">{st.t}</div>
              </>
            )}
          </motion.div>
        </AnimatePresence>
        {/* as barrinhas de progresso, como nos stories */}
        <div className="absolute inset-x-2.5 top-2 z-10 flex gap-1">
          {STORIES.map((_, i) => (
            <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
              <motion.span
                key={`${i}-${s}`}
                className="block h-full rounded-full bg-white"
                initial={{ width: i < s ? "100%" : "0%" }}
                animate={{ width: i <= s ? "100%" : "0%" }}
                transition={
                  i === s && !r.reduz
                    ? { duration: ROTEIRO_MES[i]!.ms / 1000, ease: "linear" }
                    : { duration: 0 }
                }
              />
            </span>
          ))}
        </div>
      </div>
    </Palco>
  );
}

/* ————— 9. Aniversário com festa ————— */

const ROTEIRO_ANIVERSARIO: Passo[] = [
  { id: "inicio", ms: 1000 },
  { id: "c1", ms: 900 },
  { id: "c2", ms: 900 },
  { id: "c3", ms: 900 },
  { id: "fim", ms: 2600 },
];

const PARABENS = [
  { id: "c1", quem: "Ana", cor: "bg-emerald-500", t: "Parabéns!! 🎉" },
  { id: "c2", quem: "Lucas", cor: "bg-sky-500", t: "Felicidades, muita saúde 🎂" },
  { id: "c3", quem: "Renata", cor: "bg-pink-500", t: "Muitos anos de vida! 🥳" },
];

function IlustracaoAniversario() {
  const r = useRoteiro(ROTEIRO_ANIVERSARIO);
  const coracoes = 21 + PARABENS.filter((c) => r.ja(c.id)).length;
  return (
    <Palco w={400} h={216}>
      {/* a chuva de confete */}
      <div className="pointer-events-none absolute -inset-y-4 inset-x-0 overflow-hidden">
        {Array.from({ length: 30 }, (_, i) => (
          <motion.span
            key={i}
            className="absolute top-0 h-2.5 w-1.5 rounded-sm"
            style={{
              left: `${(i * 37) % 100}%`,
              background: CORES_FESTA[i % CORES_FESTA.length],
              top: r.reduz ? `${(i * 53) % 100}%` : 0,
            }}
            initial={{ y: -20, rotate: 0 }}
            animate={r.reduz ? {} : { y: 260, rotate: 360 }}
            transition={{
              duration: 2.4 + (i % 5) * 0.3,
              delay: (i % 7) * 0.25,
              repeat: Infinity,
              ease: "linear",
            }}
          />
        ))}
      </div>
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 200, damping: 16 }}
        className="absolute left-[12px] top-[6px] flex h-[204px] w-[172px] flex-col items-center overflow-hidden rounded-3xl bg-gradient-to-br from-fuchsia-500 via-pink-500 to-amber-400 pt-2 text-white shadow-2xl"
      >
        <motion.div
          animate={r.reduz ? {} : { y: [0, -8, 0], rotate: [0, -3, 3, 0] }}
          transition={{ duration: 1.2, repeat: Infinity }}
        >
          <Boneco
            alto={140}
            festa
            camisa="#62c0ff"
            roupa="social"
            cabelo="#5b3a29"
            estilo="topete"
          />
        </motion.div>
        <div className="font-display text-[14px] font-black">Feliz aniversário! 🎂</div>
        <div className="text-[10px] opacity-90">Eduardo · 20/10</div>
        {r.em("inicio") && !r.reduz && <Estouro n={20} raio={90} />}
      </motion.div>
      <div className="absolute left-[196px] top-[16px] h-[184px] w-[192px] rounded-xl border border-border bg-card p-2.5 shadow-2xl">
        <div className="flex items-center gap-1 text-[10px] font-bold text-pink-500">
          <Cake className="h-3 w-3" /> Parabéns no Mural
          <span className="ml-auto inline-flex items-center gap-0.5 font-semibold text-foreground">
            ❤️{" "}
            <motion.span key={coracoes} initial={{ scale: 1.5 }} animate={{ scale: 1 }}>
              {coracoes}
            </motion.span>
          </span>
        </div>
        <div className="mt-2 space-y-2">
          <AnimatePresence>
            {PARABENS.filter((c) => r.ja(c.id)).map((c) => (
              <motion.div
                key={c.id}
                initial={{ opacity: 0, x: 14, scale: 0.9 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 20 }}
                className="flex gap-1.5"
              >
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white ${c.cor}`}
                >
                  {c.quem[0]}
                </span>
                <span className="rounded-xl rounded-tl-sm bg-secondary px-2 py-1 text-[10px] leading-tight">
                  <span className="block font-semibold">{c.quem}</span>
                  {c.t}
                </span>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    </Palco>
  );
}

/* ————— 10. E mais ————— */

const ROTEIRO_MAIS: Passo[] = [
  { id: "inicio", ms: 600, cursor: [200, 120] },
  { id: "vai1", ms: 450, cursor: [305, 34] },
  { id: "c1", ms: 1000, clica: true },
  { id: "vai2", ms: 450, cursor: [305, 84] },
  { id: "c2", ms: 1100, clica: true },
  { id: "vai3", ms: 450, cursor: [305, 134] },
  { id: "c3", ms: 1100, clica: true },
  { id: "vai4", ms: 450, cursor: [305, 184] },
  { id: "c4", ms: 2200, clica: true },
];

function IlustracaoMais() {
  const r = useRoteiro(ROTEIRO_MAIS);
  const linhas = [
    {
      id: "c1",
      Icone: FileSpreadsheet,
      t: "Minhas tarefas em Excel",
      antes: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[10px] font-medium">
          <Download className="h-3 w-3" /> Exportar
        </span>
      ),
      depois: (
        <motion.span
          initial={{ y: -14, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 14 }}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-emerald-600 px-2 text-[10px] font-semibold text-white"
        >
          <FileSpreadsheet className="h-3 w-3" /> tarefas.xlsx
        </motion.span>
      ),
    },
    {
      id: "c2",
      Icone: Timer,
      t: "Duração da reunião",
      antes: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md bg-red-600 px-2 text-[10px] font-semibold text-white">
          <PhoneOff className="h-3 w-3" /> Encerrar
        </span>
      ),
      depois: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-[10px] font-semibold">
          <Timer className="h-3 w-3 text-primary" /> Durou <NumeroSobe alvo={47} dur={0.8} /> min
        </span>
      ),
    },
    {
      id: "c3",
      Icone: ImageIcon,
      t: "Colar imagem no Mural e no chat",
      antes: (
        <span className="inline-flex h-6 w-[86px] items-center rounded-md border border-border px-2 text-[10px] text-muted-foreground">
          Mensagem…
        </span>
      ),
      depois: (
        <span className="inline-flex items-center gap-1">
          <motion.kbd
            initial={{ scale: 1.2 }}
            animate={{ scale: 1 }}
            className="rounded border border-border bg-secondary px-1 text-[9px] font-semibold"
          >
            Ctrl+V
          </motion.kbd>
          <motion.span
            initial={{ scale: 0, rotate: -10 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ delay: 0.25, type: "spring" }}
            className="relative h-7 w-10 overflow-hidden rounded-md bg-gradient-to-b from-sky-300 to-sky-100 shadow"
          >
            <span className="absolute bottom-0 left-0 h-3 w-7 rounded-tr-full bg-emerald-500" />
            <span className="absolute bottom-0 right-0 h-4 w-6 rounded-tl-full bg-emerald-600" />
            <span className="absolute right-1.5 top-1 h-2 w-2 rounded-full bg-amber-300" />
          </motion.span>
        </span>
      ),
    },
    {
      id: "c4",
      Icone: CalendarCheck,
      t: "Agenda travada voltou a salvar",
      antes: (
        <span className="inline-flex h-6 items-center rounded-md bg-primary px-3 text-[10px] font-semibold text-primary-foreground">
          Salvar
        </span>
      ),
      depois: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md bg-success px-2.5 text-[10px] font-semibold text-white">
          <Check className="h-3 w-3" /> Salvo
        </span>
      ),
    },
  ];
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        {linhas.map((l, i) => {
          const feito = r.ja(l.id);
          return (
            <div
              key={l.id}
              className="absolute inset-x-2 flex h-11 items-center gap-2 rounded-lg px-2"
              style={{ top: 6 + i * 50 }}
            >
              <motion.span
                key={`${l.id}-${feito}`}
                initial={feito ? { scale: 0.3 } : false}
                animate={{ scale: 1 }}
                transition={{ type: "spring", stiffness: 300, damping: 12 }}
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                  feito ? "bg-success text-white" : "border-2 border-border"
                }`}
              >
                {feito && <Check className="h-3 w-3" />}
              </motion.span>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                <l.Icone className="h-3.5 w-3.5" />
              </span>
              <span
                className={`w-[182px] text-[11px] leading-tight ${feito ? "font-semibold" : ""}`}
              >
                {l.t}
              </span>
              <span className="absolute left-[266px] flex h-full items-center">
                {feito ? l.depois : l.antes}
              </span>
            </div>
          );
        })}
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————————————————————————————————————————————————————————————————
 * A leva de 06/11/2026: Equipes em 3D, ranking e vídeo no Mural,
 * atrasadas à vista, ata em PDF e o que mais entrou desde 20/10.
 * Cada tela é apresentada pelo avatar de alguém de um setor diferente,
 * sorteado (pedido do Eduardo) — ver `useApresentadores`.
 * ———————————————————————————————————————————————————————————————— */

const AvatarAcenandoNovidade = lazy(() =>
  import("@/components/avatar-acenando").then((m) => ({ default: m.AvatarAcenando })),
);

type Apresentador = { id: string; nome: string; setor: string; config: AvatarConfig };

/**
 * Sorteia um apresentador por tela, cada um de um setor diferente, só entre
 * quem já montou o avatar. Sorteia uma vez por abertura da janela.
 */
function useApresentadores(ativo: boolean, quantos: number): Apresentador[] {
  const { users } = useFluxo();
  const [lista, setLista] = useState<Apresentador[]>([]);
  useEffect(() => {
    if (!ativo || !users.length || lista.length) return;
    let vivo = true;
    const ids = users.map((u) => u.id).filter((id) => /^\d+$/.test(id));
    carregarAvataresDe(ids)
      .then((mapa) => {
        if (!vivo) return;
        const porSetor = new Map<string, Apresentador[]>();
        for (const u of users) {
          const config = mapa.get(u.id);
          if (!config || !u.sector || u.sector === "sem-setor") continue;
          const setor = sectors.find((s) => s.id === u.sector)?.name ?? u.sector;
          const atual = porSetor.get(u.sector) ?? [];
          atual.push({ id: u.id, nome: u.name, setor, config });
          porSetor.set(u.sector, atual);
        }
        const embaralhar = <T,>(a: T[]) => {
          const c = [...a];
          for (let i = c.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [c[i], c[j]] = [c[j]!, c[i]!];
          }
          return c;
        };
        const setores = embaralhar([...porSetor.values()]);
        const escolhidos = setores.slice(0, quantos).map((g) => embaralhar(g)[0]!);
        // Menos setores com avatar que telas: repete a volta.
        while (escolhidos.length && escolhidos.length < quantos) {
          escolhidos.push(escolhidos[escolhidos.length % setores.length]!);
        }
        setLista(escolhidos);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [ativo, users, quantos, lista.length]);
  return lista;
}

const nomeCurtoDe = (n: string) => {
  const p = n.split(" ").filter(Boolean);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  return p.length > 1 ? `${cap(p[0]!)} ${cap(p[p.length - 1]!)}` : cap(p[0] ?? "");
};

/** O apresentador da tela: o avatar dando tchauzinho, com nome e setor. */
function ApresentadorDaTela({ a }: { a: Apresentador | undefined }) {
  const reduz = useReducedMotion() ?? false;
  return (
    <div className="relative flex h-full w-[7.5rem] shrink-0 flex-col items-center justify-end pb-2">
      {a && (
        <>
          <motion.span
            initial={{ opacity: 0, y: 6, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: 0.5 }}
            className="absolute left-2 top-7 z-10 rounded-xl rounded-bl-sm bg-card px-2 py-1 text-[10px] font-semibold shadow-md"
          >
            Olha só! 👋
          </motion.span>
          <div className="h-40 w-full">
            {!reduz && (
              <Suspense fallback={null}>
                <AvatarAcenandoNovidade config={a.config} humor="feliz" repetirAcenoMs={3800} className="h-full w-full" />
              </Suspense>
            )}
          </div>
          <span className="max-w-full truncate rounded-full bg-card/85 px-2 py-0.5 text-[10px] font-semibold shadow-sm">
            {nomeCurtoDe(a.nome)}
          </span>
          <span className="max-w-full truncate text-[9px] text-muted-foreground">{a.setor}</span>
        </>
      )}
    </div>
  );
}

/** Bolinha de pessoa com iniciais, para as miniaturas. */
function Bolinha({ t, cor, className = "h-7 w-7 text-[9px]" }: { t: string; cor: string; className?: string }) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full font-bold text-white shadow-sm ${className}`}
      style={{ background: cor }}
    >
      {t}
    </span>
  );
}

/* ————— 1. Equipes em 3D ————— */

const ROTEIRO_EQUIPES: Passo[] = [
  { id: "inicio", ms: 700, cursor: [190, 150] },
  { id: "vai-chip", ms: 450, cursor: [236, 52] },
  { id: "chip", ms: 1300, clica: true },
  { id: "vai-seta", ms: 450, cursor: [330, 128] },
  { id: "p2", ms: 1200, clica: true },
  { id: "p3", ms: 1200, clica: true },
  { id: "p4", ms: 1800, clica: true },
];

const TIME_TI = [
  { t: "EF", n: "Eduardo", c: "Coordenador de TI", cor: "#0f766e" },
  { t: "MP", n: "Milena", c: "Banco de dados", cor: "#7c3aed" },
  { t: "LB", n: "Lucas", c: "Infraestrutura", cor: "#0369a1" },
  { t: "RG", n: "Reginaldo", c: "Bots e IAM", cor: "#b45309" },
];

function IlustracaoEquipes() {
  const r = useRoteiro(ROTEIRO_EQUIPES);
  const noTime = r.ja("chip");
  const atual = r.ja("p4") ? 3 : r.ja("p3") ? 2 : r.ja("p2") ? 1 : 0;
  const p = TIME_TI[atual]!;
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Users className="h-3.5 w-3.5 text-primary" />
          <span className="text-[11px] font-semibold">Contatos</span>
          <span className="ml-2 rounded-md px-2 py-0.5 text-[10px] text-muted-foreground">Pessoas</span>
          <span className="rounded-md bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">Equipes</span>
        </div>
        <div className="flex gap-1.5 px-3 pt-2">
          {["Financeiro", "RH", "PCP", "TI", "Frotas"].map((s) => (
            <span
              key={s}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                s === "TI" && noTime ? "border-primary bg-primary text-primary-foreground" : "border-border"
              }`}
            >
              {s}
            </span>
          ))}
        </div>
        {noTime ? (
          <div className="mt-3 flex items-center justify-center gap-3 px-3">
            <ChevronLeft className="h-4 w-4 text-muted-foreground" />
            <AnimatePresence mode="wait">
              <motion.div
                key={atual}
                initial={{ opacity: 0, x: 30, rotateY: 40 }}
                animate={{ opacity: 1, x: 0, rotateY: 0 }}
                exit={{ opacity: 0, x: -30, rotateY: -40 }}
                transition={{ duration: 0.35 }}
                className="flex w-44 flex-col items-center rounded-xl border border-border bg-gradient-to-b from-primary/10 to-card px-3 py-2 shadow-md"
              >
                <motion.span
                  animate={r.reduz ? undefined : { y: [0, -4, 0] }}
                  transition={{ duration: 1.2, repeat: Infinity }}
                >
                  <Bolinha t={p.t} cor={p.cor} className="h-12 w-12 text-sm" />
                </motion.span>
                <span className="mt-1 text-[12px] font-bold">{p.n}</span>
                <span className="text-[10px] text-muted-foreground">{p.c}</span>
              </motion.div>
            </AnimatePresence>
            <ChevronRight className="h-4 w-4 text-primary" />
          </div>
        ) : (
          <div className="mt-6 text-center text-[11px] text-muted-foreground">Escolha um time…</div>
        )}
        {noTime && (
          <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
            {TIME_TI.map((x, i) => (
              <span key={x.t} className={i === atual ? "scale-110 transition" : "opacity-60 transition"}>
                <Bolinha t={x.t} cor={x.cor} className="h-6 w-6 text-[8px]" />
              </span>
            ))}
          </div>
        )}
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 2. Ranking no Mural ————— */

const ROTEIRO_RANKING: Passo[] = [
  { id: "inicio", ms: 2600, cursor: [200, 120] },
  { id: "vai-baixar", ms: 500, cursor: [120, 196] },
  { id: "baixa", ms: 600, clica: true },
  { id: "pdf", ms: 2400 },
];

const CORES_CONFETE = ["#f59e0b", "#10b981", "#3b82f6", "#ec4899", "#8b5cf6", "#ef4444"];

function ConfeteMiniatura() {
  const reduz = useReducedMotion() ?? false;
  if (reduz) return null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => (
        <motion.span
          key={i}
          className="absolute top-0 h-2 w-1.5 rounded-[1px]"
          style={{ left: `${(i * 37) % 100}%`, background: CORES_CONFETE[i % CORES_CONFETE.length] }}
          initial={{ y: -10, rotate: 0, opacity: 0 }}
          animate={{ y: 150, rotate: 360, opacity: [0, 1, 1, 0] }}
          transition={{ duration: 2.4 + (i % 4) * 0.4, delay: (i % 7) * 0.3, repeat: Infinity, ease: "linear" }}
        />
      ))}
    </div>
  );
}

function IlustracaoRanking() {
  const r = useRoteiro(ROTEIRO_RANKING);
  const podio = [
    { pos: 2, t: "MS", cor: "#64748b", h: "h-8", grad: "from-slate-300 to-slate-400" },
    { pos: 1, t: "MT", cor: "#d97706", h: "h-12", grad: "from-amber-300 to-amber-500" },
    { pos: 3, t: "LL", cor: "#b45309", h: "h-6", grad: "from-orange-300 to-orange-500" },
  ];
  return (
    <Palco w={380} h={216}>
      <div className={`${MOLDURA} bg-gradient-to-br from-teal-100 via-emerald-50 to-amber-50 dark:from-teal-500/20 dark:via-card dark:to-card`}>
        <div className="flex items-center gap-1.5 px-3 pt-2">
          <span className="rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-bold shadow-sm dark:bg-black/30">
            🏅 Conecta em números
          </span>
          <span className="text-[9px] text-muted-foreground">CONECTA · agora</span>
        </div>
        <div className="flex gap-2 px-3 pt-1.5">
          <div className="relative flex h-[120px] flex-1 items-end justify-center gap-1.5 rounded-lg bg-white/50 px-1 dark:bg-white/5">
            <ConfeteMiniatura />
            {podio.map((x, i) => (
              <div key={x.pos} className="flex w-14 flex-col items-center">
                <motion.span
                  animate={r.reduz ? undefined : { rotate: [0, -12, 12, -12, 0] }}
                  transition={{ duration: 1.1, delay: i * 0.4, repeat: Infinity, repeatDelay: 1.4 }}
                  className="relative"
                >
                  <Bolinha t={x.t} cor={x.cor} className="h-9 w-9 text-[10px]" />
                  <span className="absolute -right-2 -top-1 text-[11px]">👋</span>
                </motion.span>
                <div className={`mt-1 grid w-full place-items-center rounded-t-md bg-gradient-to-b ${x.grad} ${x.h} text-[12px] font-black text-white`}>
                  {x.pos}
                </div>
              </div>
            ))}
          </div>
          <div className="flex w-[118px] flex-col gap-1">
            {[
              ["4º", "Alanis", "301"],
              ["5º", "Mylleny", "256"],
              ["6º", "Liliane", "231"],
              ["7º", "Paulo", "217"],
            ].map(([p, n, v]) => (
              <span key={p} className="flex items-center gap-1 rounded-md bg-white/75 px-1.5 py-1 text-[9px] shadow-sm dark:bg-white/5">
                <b className="w-4 text-muted-foreground">{p}</b>
                <span className="flex-1 truncate font-semibold">{n}</span>
                <b className="text-teal-700 dark:text-teal-300">{v}</b>
              </span>
            ))}
          </div>
        </div>
        <div className="absolute inset-x-3 bottom-2 flex items-center gap-2 rounded-lg border border-primary/30 bg-card/90 px-2 py-1.5">
          <span className="grid h-5 w-5 place-items-center rounded bg-primary text-primary-foreground">
            <FileDown className="h-3 w-3" />
          </span>
          <span className="flex-1 text-[10px] font-semibold">Baixe aqui a lista completa</span>
          <span className="text-[9px] font-semibold text-primary">Ver e baixar</span>
        </div>
        <AnimatePresence>
          {r.ja("pdf") && (
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0 }}
              className="absolute right-4 top-4 w-36 rounded-lg border border-border bg-card p-2 shadow-2xl"
            >
              <div className="mb-1 flex items-center gap-1 text-[9px] font-semibold text-muted-foreground">
                <FileText className="h-3 w-3 text-red-500" /> Nova guia · PDF
              </div>
              <div className="rounded bg-teal-900 px-1.5 py-1 text-[8px] font-bold text-white">Conecta em números</div>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="mt-1 h-1.5 rounded bg-secondary" style={{ width: `${90 - i * 12}%` }} />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 3. Vídeo no Mural ————— */

const ROTEIRO_VIDEO: Passo[] = [
  { id: "inicio", ms: 500, cursor: [200, 60] },
  { id: "digita", ms: 1500 },
  { id: "vai-video", ms: 450, cursor: [74, 100] },
  { id: "video", ms: 1000, clica: true },
  { id: "vai-publicar", ms: 450, cursor: [322, 100] },
  { id: "publica", ms: 500, clica: true },
  { id: "post", ms: 3000 },
];

function IlustracaoVideo() {
  const r = useRoteiro(ROTEIRO_VIDEO);
  const tocando = r.ja("post");
  const progresso = useContador(tocando && !r.reduz, 120, 100);
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        {!r.ja("post") ? (
          <div className="p-3">
            <div className="h-14 rounded-lg border border-border px-2 py-1.5 text-[11px]">
              {r.ja("digita") ? <Digitando texto="Plantio de hoje no talhão 12 🌱" /> : <span className="text-muted-foreground">Compartilhe uma novidade…</span>}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-medium ${r.ja("video") ? "bg-secondary" : "text-muted-foreground"}`}>
                <ImageIcon className="h-3 w-3" /> Fotos e vídeo
              </span>
              <span className="ml-auto inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1 text-[10px] font-semibold text-primary-foreground">
                <Send className="h-3 w-3" /> Publicar
              </span>
            </div>
            {r.ja("video") && (
              <motion.div
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="relative mt-2 h-16 w-24 overflow-hidden rounded-md bg-gradient-to-br from-emerald-700 to-emerald-900"
              >
                <span className="absolute bottom-0 left-0 h-6 w-full bg-gradient-to-t from-amber-900/70 to-transparent" />
                <span className="absolute inset-0 grid place-items-center">
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-black/50 text-white">
                    <Play className="h-3 w-3 fill-current" />
                  </span>
                </span>
                <span className="absolute bottom-0.5 right-1 text-[8px] font-semibold text-white">0:42</span>
              </motion.div>
            )}
          </div>
        ) : (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="p-3">
            <div className="flex items-center gap-2">
              <Bolinha t="VC" cor="#0f766e" />
              <div>
                <p className="text-[11px] font-semibold">Você</p>
                <p className="text-[9px] text-muted-foreground">agora · Campo</p>
              </div>
            </div>
            <p className="mt-1.5 text-[11px]">Plantio de hoje no talhão 12 🌱</p>
            <div className="relative mt-1.5 h-24 overflow-hidden rounded-lg bg-gradient-to-br from-emerald-700 to-emerald-950">
              {[0, 1, 2, 3, 4].map((i) => (
                <motion.span
                  key={i}
                  className="absolute bottom-3 h-6 w-1 rounded-t-full bg-emerald-300"
                  style={{ left: `${15 + i * 17}%` }}
                  animate={r.reduz ? undefined : { scaleY: [1, 1.2, 1] }}
                  transition={{ duration: 1.4, delay: i * 0.15, repeat: Infinity }}
                />
              ))}
              <div className="absolute inset-x-2 bottom-1.5 flex items-center gap-1.5">
                <Pause className="h-3 w-3 text-white" />
                <div className="h-1 flex-1 overflow-hidden rounded bg-white/30">
                  <div className="h-full bg-white" style={{ width: `${progresso}%` }} />
                </div>
                <span className="text-[8px] text-white">0:{String(Math.round((progresso * 42) / 100)).padStart(2, "0")}</span>
              </div>
            </div>
          </motion.div>
        )}
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 4. Atrasadas sempre à vista ————— */

const ROTEIRO_ATRASADAS: Passo[] = [
  { id: "inicio", ms: 700, cursor: [200, 150] },
  { id: "vai-filtro", ms: 450, cursor: [190, 22] },
  { id: "filtro", ms: 1400, clica: true },
  { id: "vai-concluir", ms: 450, cursor: [126, 62] },
  { id: "conclui", ms: 2400, clica: true },
];

function IlustracaoAtrasadas() {
  const r = useRoteiro(ROTEIRO_ATRASADAS);
  const filtrou = r.ja("filtro");
  const concluiu = r.ja("conclui");
  const tarefas = [
    { t: "Enviar relatório de horas", d: 3 },
    { t: "Conferir notas do mês", d: 2 },
    { t: "Atualizar planilha do EPI", d: 1 },
  ];
  return (
    <Palco w={380} h={216}>
      <div className={`${MOLDURA} flex`}>
        <div className="w-[104px] shrink-0 border-r border-border bg-secondary/40 p-2">
          {["Início", "Mural", "Minhas tarefas", "Pack diário"].map((m) => (
            <div
              key={m}
              className={`mb-1 flex items-center justify-between rounded px-1.5 py-1 text-[9px] ${m === "Minhas tarefas" ? "bg-card font-semibold shadow-sm" : "text-muted-foreground"}`}
            >
              {m}
              {m === "Minhas tarefas" && (
                <motion.span
                  key={concluiu ? "2" : "3"}
                  initial={{ scale: 1.6 }}
                  animate={{ scale: 1 }}
                  className="grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[8px] font-bold text-white"
                >
                  {concluiu ? 2 : 3}
                </motion.span>
              )}
            </div>
          ))}
        </div>
        <div className="flex-1 p-2">
          <div className="flex gap-1">
            {["Hoje", "Atrasadas", "Em aberto"].map((f) => (
              <span
                key={f}
                className={`rounded-full border px-2 py-0.5 text-[9px] font-medium ${f === "Atrasadas" && filtrou ? "border-red-500 bg-red-500 text-white" : "border-border"}`}
              >
                {f}
              </span>
            ))}
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {tarefas.map((x, i) => {
              const feita = concluiu && i === 0;
              return (
                <motion.div
                  key={x.t}
                  initial={false}
                  animate={{ opacity: feita ? 0.45 : 1 }}
                  className="flex items-center gap-1.5 rounded-md border border-border px-1.5 py-1.5"
                >
                  <span className={`grid h-3.5 w-3.5 place-items-center rounded-full ${feita ? "bg-success text-white" : "border-2 border-border"}`}>
                    {feita && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <span className={`flex-1 truncate text-[10px] ${feita ? "line-through" : "font-medium"}`}>{x.t}</span>
                  {filtrou && !feita && (
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: i * 0.12 }}
                      className="rounded bg-red-500/15 px-1 text-[8px] font-semibold text-red-600 dark:text-red-400"
                    >
                      Atrasada há {x.d} dia{x.d > 1 ? "s" : ""}
                    </motion.span>
                  )}
                </motion.div>
              );
            })}
          </div>
        </div>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 5. Ata em PDF ————— */

const ROTEIRO_ATA_PDF: Passo[] = [
  { id: "inicio", ms: 800, cursor: [200, 160] },
  { id: "vai-btn", ms: 450, cursor: [300, 62] },
  { id: "exporta", ms: 500, clica: true },
  { id: "pdf", ms: 3000 },
];

function IlustracaoAtaPdf() {
  const r = useRoteiro(ROTEIRO_ATA_PDF);
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <FileText className="h-3.5 w-3.5 text-primary" />
          <span className="text-[11px] font-semibold">Atas & Planos</span>
        </div>
        <div className="m-3 flex items-center gap-2 rounded-lg border border-border p-2">
          <div className="flex-1">
            <p className="text-[11px] font-semibold">Reunião de alinhamento · PCP</p>
            <p className="text-[9px] text-muted-foreground">05/11 · 47 min · 6 pessoas</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground">
            <Download className="h-3 w-3" /> Exportar PDF
          </span>
        </div>
        <AnimatePresence>
          {r.ja("pdf") && (
            <motion.div
              initial={{ y: 80, opacity: 0, rotate: 4 }}
              animate={{ y: 0, opacity: 1, rotate: -2 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 160, damping: 16 }}
              className="absolute bottom-2 left-1/2 w-52 -translate-x-1/2 rounded-md border border-border bg-white p-2 text-slate-800 shadow-2xl"
            >
              <p className="text-[9px] font-bold">ATA · Reunião de alinhamento</p>
              <p className="mt-1 text-[7px] font-semibold text-slate-500">RESUMO</p>
              <div className="h-1 w-11/12 rounded bg-slate-200" />
              <div className="mt-0.5 h-1 w-9/12 rounded bg-slate-200" />
              <p className="mt-1 text-[7px] font-semibold text-slate-500">PLANO DE AÇÃO</p>
              {[80, 45, 100].map((v, i) => (
                <div key={i} className="mt-0.5 flex items-center gap-1">
                  <div className="h-1 w-16 rounded bg-slate-200" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded bg-slate-100">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${v}%` }}
                      transition={{ delay: 0.3 + i * 0.2, duration: 0.6 }}
                      className={`h-full ${v === 100 ? "bg-emerald-500" : "bg-amber-400"}`}
                    />
                  </div>
                </div>
              ))}
              <p className="mt-1 text-[7px] font-semibold text-slate-500">TRANSCRIÇÃO</p>
              <div className="h-1 w-10/12 rounded bg-slate-200" />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— 6. E mais (novembro) ————— */

const ROTEIRO_MAIS_NOV: Passo[] = [
  { id: "inicio", ms: 600, cursor: [200, 120] },
  { id: "vai1", ms: 450, cursor: [305, 34] },
  { id: "c1", ms: 1000, clica: true },
  { id: "vai2", ms: 450, cursor: [305, 84] },
  { id: "c2", ms: 1100, clica: true },
  { id: "vai3", ms: 450, cursor: [305, 134] },
  { id: "c3", ms: 1100, clica: true },
  { id: "vai4", ms: 450, cursor: [305, 184] },
  { id: "c4", ms: 2200, clica: true },
];

function IlustracaoMaisNovembro() {
  const r = useRoteiro(ROTEIRO_MAIS_NOV);
  const linhas = [
    {
      id: "c1",
      Icone: ListChecks,
      t: "Checklist “só desta vez”",
      antes: <span className="text-[10px] text-muted-foreground">☐ Levar o EPI novo</span>,
      depois: (
        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
          só desta vez
        </span>
      ),
    },
    {
      id: "c2",
      Icone: Timer,
      t: "Cronômetro e rascunho resistem a queda",
      antes: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md bg-red-600/90 px-2 text-[10px] font-semibold text-white">
          ⚡ caiu!
        </span>
      ),
      depois: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-[10px] font-semibold">
          <Timer className="h-3 w-3 text-primary" /> voltou em 0:42
        </span>
      ),
    },
    {
      id: "c3",
      Icone: Zap,
      t: "CONECTA mais rápido",
      antes: <span className="text-[10px] text-muted-foreground">carregando…</span>,
      depois: (
        <span className="inline-flex h-6 items-center gap-1 rounded-md bg-success px-2 text-[10px] font-semibold text-white">
          <Zap className="h-3 w-3" /> na hora
        </span>
      ),
    },
    {
      id: "c4",
      Icone: Ribbon,
      t: "Novembro Azul e rostos femininos no avatar",
      antes: <span className="text-[10px] text-muted-foreground">abrir o login…</span>,
      depois: (
        <motion.span
          initial={{ scale: 0, rotate: -20 }}
          animate={{ scale: 1, rotate: 0 }}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-blue-600 px-2 text-[10px] font-semibold text-white"
        >
          🎗️ Novembro Azul
        </motion.span>
      ),
    },
  ];
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        {linhas.map((l, i) => {
          const feito = r.ja(l.id);
          return (
            <div
              key={l.id}
              className="absolute inset-x-2 flex h-11 items-center gap-2 rounded-lg px-2"
              style={{ top: 6 + i * 50 }}
            >
              <motion.span
                key={`${l.id}-${feito}`}
                initial={feito ? { scale: 0.3 } : false}
                animate={{ scale: 1 }}
                transition={{ type: "spring", stiffness: 300, damping: 12 }}
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                  feito ? "bg-success text-white" : "border-2 border-border"
                }`}
              >
                {feito && <Check className="h-3 w-3" />}
              </motion.span>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                <l.Icone className="h-3.5 w-3.5" />
              </span>
              <span className={`w-[182px] text-[11px] leading-tight ${feito ? "font-semibold" : ""}`}>{l.t}</span>
              <span className="absolute left-[266px] flex h-full items-center">{feito ? l.depois : l.antes}</span>
            </div>
          );
        })}
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— Conversor 1. O conversor: segurar o Ctrl, a roda, soltar o arquivo ————— */

/*
 * A roda de verdade em miniatura: os blocos prontos (os que aparecem para todo
 * mundo), na ordem da tela, lidos do próprio catálogo. O escuro é o da roda (ver
 * `conversor/visual.ts`): ela é escura nos dois temas, e o destaque é o
 * `--acento`, que sai da cor primária da paleta de cada pessoa.
 */
const BLOCOS_DA_RODA = BLOCOS.filter((b) => BLOCOS_PRONTOS.has(b.id));

/**
 * O bloco da mini-roda encolhe quando a roda enche: com 32 px, a partir de 14 blocos um
 * encostaria no outro (a distância entre os centros é a corda de 2π/n no raio 70).
 */
function blocoDaMiniRoda(n: number, raio: number): number {
  return Math.min(32, Math.floor(0.82 * 2 * raio * Math.sin(Math.PI / Math.max(n, 2))));
}

/** A janela do app no palco (à esquerda dela fica a "área de trabalho") e a roda dentro dela. */
const JANELA_X = 78;
const RODA = {
  cx: 151,
  cy: 108,
  raio: 70,
  bloco: blocoDaMiniRoda(BLOCOS_DA_RODA.length, 70),
  miolo: 84,
};

function posicaoNaRoda(i: number, n: number) {
  const angulo = (i / n) * 2 * Math.PI; // 0 = alto, sentido do relógio, como na roda
  return { x: RODA.cx + RODA.raio * Math.sin(angulo), y: RODA.cy - RODA.raio * Math.cos(angulo) };
}

/** O bloco onde a foto é solta: "Reduzir imagem" converte direto, sem tela no meio. */
const ID_DO_ALVO = "reduzir-imagem";
const ALVO = posicaoNaRoda(
  Math.max(
    0,
    BLOCOS_DA_RODA.findIndex((b) => b.id === ID_DO_ALVO),
  ),
  BLOCOS_DA_RODA.length,
);

const ROTEIRO_CONVERSOR: Passo[] = [
  { id: "inicio", ms: 900, cursor: [262, 176] },
  { id: "ctrl", ms: 1100 }, // a tecla afunda e fica segurada
  { id: "roda", ms: 900, cursor: [34, 46] }, // a roda abre; o cursor vai até a foto
  { id: "pega", ms: 450, clica: true },
  { id: "arrasta", ms: 700, cursor: [JANELA_X + ALVO.x, ALVO.y + 2] },
  { id: "sobre", ms: 700 }, // o bloco sob o arquivo cresce e o centro diz o que ele faz
  { id: "solta", ms: 1300, clica: true },
  { id: "pronto", ms: 2700, cursor: [250, 128] }, // a roda fecha; o resultado fica no aviso
];

const SOMBRA_DO_ATIVO =
  "0 0 0 2px var(--acento), 0 8px 26px color-mix(in oklab, var(--acento) 55%, transparent)";
const SOMBRA_DO_QUE_ACEITA =
  "0 0 0 1.5px color-mix(in oklab, var(--acento) 85%, transparent), 0 0 16px color-mix(in oklab, var(--acento) 45%, transparent)";

/** A foto de exemplo: céu, morro e sol, como a do "colar imagem". */
function FotoDeExemplo() {
  return (
    <span className="relative block h-full w-full overflow-hidden bg-gradient-to-b from-sky-300 to-sky-100">
      <span className="absolute bottom-0 left-0 h-[45%] w-[70%] rounded-tr-full bg-emerald-500" />
      <span className="absolute bottom-0 right-0 h-[60%] w-[55%] rounded-tl-full bg-emerald-600" />
      <span className="absolute right-[14%] top-[12%] h-[22%] w-[18%] rounded-full bg-amber-300" />
    </span>
  );
}

function IlustracaoConversor() {
  const r = useRoteiro(ROTEIRO_CONVERSOR);
  /* Com "menos movimento" a cena fica parada, e o quadro parado é a roda aberta com o
     bloco escolhido — o último passo (a roda já fechada, só o aviso) não mostraria a novidade. */
  const parada = r.reduz;
  const segurando = !parada && r.ja("ctrl") && !r.ja("pega");
  const rodaAberta = parada || (r.ja("roda") && !r.ja("pronto"));
  const arrastando = !parada && r.ja("pega") && !r.ja("solta");
  // Como na roda de verdade: o bloco cresce com o arquivo em cima e volta ao tamanho no soltar.
  const sobre = parada || r.em("sobre");
  return (
    <Palco w={380} h={216}>
      {/* a "área de trabalho": a foto que vai ser arrastada */}
      <div className="absolute left-[8px] top-[24px] flex w-[52px] flex-col items-center gap-1">
        <span className="h-[36px] w-[44px] overflow-hidden rounded-md shadow-md ring-1 ring-black/10">
          <FotoDeExemplo />
        </span>
        <span className="text-center text-[8px] font-medium leading-tight">
          campo.jpg
          <span className="block text-muted-foreground">4,2 MB</span>
        </span>
      </div>

      {/* a tecla Ctrl, que afunda e fica segurada até a roda abrir */}
      <div className="absolute left-[9px] top-[140px] flex w-[52px] flex-col items-center gap-1">
        <span
          className={`grid h-[32px] w-[52px] place-items-center rounded-lg border border-border bg-card text-[11px] font-semibold transition-all duration-100 ${
            segurando ? "translate-y-[3px] shadow-none" : "shadow-[0_3px_0_var(--border)]"
          }`}
        >
          Ctrl
        </span>
        <span className="mt-1 h-1 w-[44px] overflow-hidden rounded-full bg-border">
          <motion.span
            className="block h-full rounded-full bg-primary"
            initial={false}
            animate={{ width: segurando ? "100%" : "0%" }}
            transition={{ duration: segurando && !r.reduz ? 0.4 : 0.15, ease: "linear" }}
          />
        </span>
        <span className="text-[8px] font-medium text-muted-foreground">segure</span>
      </div>

      {/* a janela do CONECTA */}
      <div className={MOLDURA} style={{ left: JANELA_X, ...ESTILO_DO_ACENTO }}>
        {/* o app por trás: o menu e uma lista de tarefas */}
        <div className="absolute inset-y-0 left-0 w-[30px] border-r border-border bg-secondary/60 pt-1">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="mx-auto mt-2 block h-3.5 w-3.5 rounded bg-border" />
          ))}
        </div>
        <div className="absolute left-[42px] right-3 top-3 space-y-1.5">
          <span className="block h-2.5 w-24 rounded bg-foreground/15" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span
              key={i}
              className="flex items-center gap-2 rounded-md border border-border/70 px-2 py-1.5"
            >
              <span className="h-2.5 w-2.5 rounded-full border border-border" />
              <span
                className="h-1.5 rounded bg-foreground/10"
                style={{ width: 70 + ((i * 41) % 100) }}
              />
            </span>
          ))}
        </div>

        <AnimatePresence>
          {rodaAberta && (
            <motion.div
              key="roda"
              className="absolute inset-0 z-10 text-white"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {/* o véu escuro, sem desfoque, como o de verdade */}
              <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/75 via-zinc-950/80 to-zinc-950/90" />
              <div
                className="absolute rounded-full"
                style={{
                  left: RODA.cx - 92,
                  top: RODA.cy - 92,
                  width: 184,
                  height: 184,
                  background:
                    "radial-gradient(circle, color-mix(in oklab, var(--acento) 16%, transparent) 0%, transparent 68%)",
                }}
              />
              <div
                className="absolute rounded-full border border-white/10"
                style={{
                  left: RODA.cx - RODA.raio,
                  top: RODA.cy - RODA.raio,
                  width: RODA.raio * 2,
                  height: RODA.raio * 2,
                }}
              />
              {/* o miolo: o que o bloco sob o arquivo faz */}
              <div
                className="absolute grid place-items-center rounded-full border border-white/10 bg-white/[0.06] px-2 text-center"
                style={{
                  left: RODA.cx - RODA.miolo / 2,
                  top: RODA.cy - RODA.miolo / 2,
                  width: RODA.miolo,
                  height: RODA.miolo,
                }}
              >
                {r.em("solta") ? (
                  <span className="text-[9px] font-semibold leading-tight">
                    Reduzindo…
                    <span className="mt-0.5 block text-[13px] text-[var(--acento)]">
                      <NumeroSobe alvo={100} dur={1} sufixo="%" />
                    </span>
                  </span>
                ) : sobre ? (
                  <span className="leading-tight">
                    <span className="block text-[6.5px] font-bold uppercase tracking-wider text-white/50">
                      Imagem
                    </span>
                    <span className="block text-[9.5px] font-semibold">Reduzir imagem</span>
                    <span className="mt-0.5 block whitespace-nowrap text-[7px] font-medium text-[var(--acento)]">
                      Foto → Imagem leve
                    </span>
                  </span>
                ) : (
                  <span className="leading-tight">
                    <span className="block text-[9.5px] font-semibold">Converter arquivo</span>
                    <span className="mt-0.5 block text-[7px] text-white/60">
                      {arrastando ? "Solte num bloco aceso" : "Arraste até um bloco"}
                    </span>
                  </span>
                )}
              </div>

              {BLOCOS_DA_RODA.map((b, i) => {
                const p = posicaoNaRoda(i, BLOCOS_DA_RODA.length);
                const ehAlvo = b.id === ID_DO_ALVO;
                const ativo = ehAlvo && sobre;
                // Uma foto: os blocos de PDF apagam, os de imagem acendem (como no arraste de verdade).
                const aceita = b.aceita.ext.includes("jpg");
                const Icone = b.icone;
                return (
                  <motion.div
                    key={b.id}
                    className="absolute"
                    style={{
                      left: p.x - RODA.bloco / 2,
                      top: p.y - RODA.bloco / 2,
                      width: RODA.bloco,
                      height: RODA.bloco,
                      zIndex: ativo ? 2 : 1,
                    }}
                    initial={{ x: RODA.cx - p.x, y: RODA.cy - p.y, scale: 0.3, opacity: 0 }}
                    animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 240, damping: 22, delay: i * 0.03 }}
                  >
                    <motion.span
                      className={`relative grid h-full w-full place-items-center rounded-full border transition-[opacity,filter,background-color,border-color] duration-200 ${
                        ativo ? "border-[var(--acento)] bg-white/20" : "border-white/15 bg-white/10"
                      } ${arrastando && !aceita ? "opacity-35 grayscale" : ""}`}
                      style={{
                        boxShadow: ativo
                          ? SOMBRA_DO_ATIVO
                          : arrastando && aceita
                            ? SOMBRA_DO_QUE_ACEITA
                            : "0 4px 12px rgb(0 0 0 / 0.35)",
                      }}
                      animate={{ scale: ativo ? 1.3 : 1 }}
                      transition={{ type: "spring", stiffness: 420, damping: 26, mass: 0.6 }}
                    >
                      <Icone className="h-3.5 w-3.5" strokeWidth={1.75} />
                      {ehAlvo && r.em("solta") && (
                        <svg
                          className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                          viewBox="0 0 100 100"
                        >
                          <motion.circle
                            cx="50"
                            cy="50"
                            r="46"
                            fill="none"
                            stroke="var(--acento)"
                            strokeWidth="6"
                            strokeLinecap="round"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 1, ease: "easeOut" }}
                          />
                        </svg>
                      )}
                    </motion.span>
                  </motion.div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* a roda fechou: o resultado fica no aviso */}
        <AnimatePresence>
          {!parada && r.ja("pronto") && (
            <motion.div
              key="aviso"
              className="absolute bottom-3 right-3 z-20 flex w-[180px] items-start gap-2 rounded-lg border border-border bg-card p-2 shadow-xl"
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 22 }}
            >
              <span className="mt-px grid h-4 w-4 shrink-0 place-items-center rounded-full bg-success text-white">
                <Check className="h-2.5 w-2.5" />
              </span>
              <span className="min-w-0 text-[9px] leading-tight">
                <span className="block truncate font-semibold">Pronto: campo-reduzida.jpg</span>
                <span className="text-muted-foreground">380 KB · antes, 4,2 MB</span>
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* a foto indo junto com o cursor, e entrando no bloco ao soltar */}
      <motion.div
        className="pointer-events-none absolute left-0 top-0 z-30 h-[30px] w-[38px] overflow-hidden rounded-md shadow-lg ring-2 ring-white"
        initial={false}
        animate={{
          x: r.cursor[0] - 12,
          y: r.cursor[1] - 4,
          opacity: arrastando ? 0.95 : 0,
          scale: r.ja("solta") ? 0.2 : 1,
          rotate: arrastando ? -6 : 0,
        }}
        transition={{ duration: 0.5, ease: [0.4, 0, 0.2, 1] }}
      >
        <FotoDeExemplo />
      </motion.div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— Conversor 2. O Editor de PDF ————— */

const ROTEIRO_EDITOR: Passo[] = [
  { id: "inicio", ms: 900, cursor: [330, 172] },
  { id: "vai", ms: 550, cursor: [214, 99] }, // até o valor, no texto do próprio PDF
  { id: "clica", ms: 700, clica: true }, // a linha vira campo de edição
  { id: "digita", ms: 1500 },
  { id: "vai-assinar", ms: 550, cursor: [91, 16] },
  { id: "assinar", ms: 450, clica: true },
  { id: "assina", ms: 1500, cursor: [262, 182] },
  { id: "vai-salvar", ms: 550, cursor: [343, 16] },
  { id: "salva", ms: 2600, clica: true },
];

/** As ferramentas da barra, na ordem da tela: Editar, Texto, Imagem, Assinatura | Realce, Desenho, Caixa. */
const FERRAMENTAS_DO_EDITOR = [
  MousePointer2,
  Type,
  ImagePlus,
  Signature,
  Highlighter,
  Pencil,
  Square,
] as const;

function IlustracaoEditorDePdf() {
  const r = useRoteiro(ROTEIRO_EDITOR);
  const editando = r.ja("clica") && !r.ja("vai-assinar");
  const assinando = r.ja("assinar") && !r.ja("vai-salvar");
  const ferramenta = assinando ? 3 : 0;
  return (
    <Palco w={380} h={216}>
      <div
        className="absolute inset-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900 text-white shadow-2xl"
        style={ESTILO_DO_ACENTO}
      >
        {/* a barra das ferramentas, com o Salvar na cor de destaque */}
        <div className="absolute inset-x-0 top-0 flex h-[32px] items-center gap-0.5 border-b border-white/10 px-2">
          {FERRAMENTAS_DO_EDITOR.map((Icone, i) => (
            <span key={i} className="flex items-center">
              {i === 4 && <span className="mx-1 h-4 w-px bg-white/10" />}
              <span
                className={`grid h-[22px] w-[22px] place-items-center rounded-md transition-colors ${
                  ferramenta === i ? "bg-white/20 text-white" : "text-white/60"
                }`}
              >
                <Icone className="h-3 w-3" />
              </span>
            </span>
          ))}
          <motion.span
            className="ml-auto inline-flex h-[20px] items-center gap-1 rounded-full bg-[var(--acento)] px-2.5 text-[9px] font-semibold text-neutral-950"
            animate={r.em("salva") && !r.reduz ? { scale: [1, 0.9, 1] } : { scale: 1 }}
            transition={{ duration: 0.3 }}
          >
            <Check className="h-2.5 w-2.5" /> Salvar
          </motion.span>
        </div>

        {/* as páginas, na coluna da esquerda */}
        <div className="absolute bottom-0 left-0 top-[32px] w-[52px] space-y-2 border-r border-white/10 px-[9px] pt-2.5">
          <span className="block h-[46px] w-[34px] rounded-sm bg-white ring-2 ring-[var(--acento)]" />
          <span className="block h-[46px] w-[34px] rounded-sm bg-white/75" />
          <span className="block h-[46px] w-[34px] rounded-sm bg-white/75" />
        </div>

        {/* a página: o texto é o do PDF, e é ele que muda */}
        <div className="absolute left-[112px] top-[42px] h-[200px] w-[196px] rounded-sm bg-white text-neutral-800 shadow-lg">
          <div className="absolute left-[14px] top-[10px] text-[8.5px] font-bold tracking-wide">
            CONTRATO DE SERVIÇO
          </div>
          {[150, 168, 122].map((w, i) => (
            <span
              key={i}
              className="absolute left-[14px] h-[3px] rounded bg-neutral-300"
              style={{ top: 26 + i * 7, width: w }}
            />
          ))}
          <div
            className={`absolute left-[11px] top-[49px] flex h-[16px] items-center rounded-sm px-[3px] text-[9px] ${
              editando ? "ring-2 ring-[var(--acento)]" : ""
            }`}
          >
            <span>Valor mensal:&nbsp;</span>
            {r.ja("digita") ? (
              <span className="font-semibold">
                {r.em("digita") ? <Digitando texto="R$ 1.350,00" cadaMs={110} /> : "R$ 1.350,00"}
                {editando && !r.reduz && (
                  <motion.span
                    className="ml-px inline-block h-[10px] w-px translate-y-[1px] bg-neutral-900"
                    animate={{ opacity: [1, 0, 1] }}
                    transition={{ duration: 0.9, repeat: Infinity }}
                  />
                )}
              </span>
            ) : (
              <span className={`font-semibold ${r.em("clica") ? "rounded-[2px] bg-sky-200" : ""}`}>
                R$ 1.200,00
              </span>
            )}
          </div>
          {[164, 140, 158, 96].map((w, i) => (
            <span
              key={i}
              className="absolute left-[14px] h-[3px] rounded bg-neutral-300"
              style={{ top: 74 + i * 7, width: w }}
            />
          ))}
          {/* a assinatura, sobre a linha */}
          <svg className="absolute left-[44px] top-[112px] h-[30px] w-[110px]" viewBox="0 0 110 30">
            {r.ja("assina") && (
              <motion.path
                d="M4 22 C 12 4, 20 4, 18 18 C 17 26, 28 10, 34 14 C 40 18, 42 24, 50 12 C 56 4, 60 22, 68 18 C 76 14, 80 8, 88 16 C 94 22, 100 14, 106 12"
                fill="none"
                stroke="#1e3a8a"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: r.reduz ? 1 : 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 1, delay: 0.35, ease: "easeInOut" }}
              />
            )}
          </svg>
          <span className="absolute left-[44px] top-[143px] h-px w-[110px] bg-neutral-400" />
          <span className="absolute left-[44px] top-[146px] w-[110px] text-center text-[7px] text-neutral-500">
            Contratante
          </span>
        </div>

        {/* salvo: o arquivo novo sai pronto */}
        <AnimatePresence>
          {r.ja("salva") && (
            <motion.div
              key="salvo"
              className="absolute bottom-3 right-3 z-20 flex w-[196px] items-start gap-2 rounded-lg border border-border bg-card p-2 text-foreground shadow-xl"
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{
                type: "spring",
                stiffness: 260,
                damping: 22,
                delay: r.reduz ? 0 : 0.25,
              }}
            >
              <span className="mt-px grid h-4 w-4 shrink-0 place-items-center rounded-full bg-success text-white">
                <Check className="h-2.5 w-2.5" />
              </span>
              <span className="min-w-0 text-[9px] leading-tight">
                <span className="block truncate font-semibold">Pronto: contrato-editado.pdf</span>
                <span className="text-muted-foreground">Texto trocado e assinado</span>
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— Conversor 3. Os documentos não saem do computador ————— */

const ROTEIRO_SEGURO: Passo[] = [
  { id: "inicio", ms: 900 },
  { id: "converte", ms: 1500 },
  { id: "bloqueia", ms: 1300 },
  { id: "fim", ms: 2800 },
];

/** Um arquivo pequeno, com a etiqueta do tipo. */
function ArquivoMini({ nome, tipo, cor }: { nome: string; tipo: string; cor: string }) {
  return (
    <span className="flex w-[64px] flex-col items-center gap-1">
      <span className="relative block h-[56px] w-[44px] rounded-md border border-border bg-background shadow-sm">
        <span className="absolute right-0 top-0 h-3 w-3 rounded-bl-md border-b border-l border-border bg-secondary" />
        {[24, 20, 26].map((w, i) => (
          <span
            key={i}
            className="absolute left-[7px] h-[2px] rounded bg-foreground/15"
            style={{ top: 16 + i * 5, width: w }}
          />
        ))}
        <span
          className={`absolute bottom-2 left-1 rounded-sm px-1 text-[7px] font-bold text-white ${cor}`}
        >
          {tipo}
        </span>
      </span>
      <span className="max-w-full truncate text-[8px] font-medium">{nome}</span>
    </span>
  );
}

function IlustracaoConversorSeguro() {
  const r = useRoteiro(ROTEIRO_SEGURO);
  const convertendo = r.em("converte") && !r.reduz;
  return (
    <Palco w={380} h={216}>
      {/* o computador da pessoa: é aqui dentro que tudo acontece */}
      <div
        className={`absolute left-[14px] top-[6px] h-[150px] w-[214px] overflow-hidden rounded-xl border bg-card shadow-2xl transition-[box-shadow,border-color] duration-500 ${
          r.ja("fim")
            ? "border-success shadow-[0_0_0_3px_color-mix(in_oklab,var(--success)_30%,transparent)]"
            : "border-border"
        }`}
      >
        <div className="flex h-6 items-center gap-1.5 border-b border-border px-2.5 text-[9px] font-semibold text-muted-foreground">
          <Monitor className="h-3 w-3" /> Seu computador
        </div>
        <div className="relative h-[124px]">
          <span className="absolute left-[16px] top-[22px]">
            <ArquivoMini nome="contrato.pdf" tipo="PDF" cor="bg-red-500" />
          </span>
          <motion.span
            className="absolute left-[93px] top-[38px] grid h-7 w-7 place-items-center rounded-full bg-primary/15 text-primary"
            animate={convertendo ? { rotate: 360 } : { rotate: 0 }}
            transition={
              convertendo ? { duration: 1, repeat: Infinity, ease: "linear" } : { duration: 0 }
            }
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </motion.span>
          <AnimatePresence>
            {r.ja("converte") && (
              <motion.span
                key="convertido"
                className="absolute left-[136px] top-[22px]"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{
                  delay: r.reduz ? 0 : 0.9,
                  type: "spring",
                  stiffness: 260,
                  damping: 18,
                }}
              >
                <ArquivoMini nome="contrato.png" tipo="PNG" cor="bg-sky-500" />
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </div>
      {/* o pé do monitor */}
      <span
        className="absolute left-[105px] top-[156px] h-[14px] w-[32px] bg-border"
        style={{ clipPath: "polygon(22% 0, 78% 0, 100% 100%, 0 100%)" }}
      />
      <span className="absolute left-[86px] top-[169px] h-[5px] w-[70px] rounded-full bg-border" />

      {/* o site de conversão, lá fora: o caminho até ele fica fechado */}
      <svg className="absolute left-[230px] top-[50px] h-[34px] w-[46px]" viewBox="0 0 46 34">
        <motion.path
          d="M2 30 C 14 28, 28 12, 44 4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeDasharray="3 3"
          className="text-muted-foreground"
          initial={false}
          // Só a opacidade: animar o comprimento do traço troca o tracejado por linha contínua.
          animate={{ opacity: r.ja("converte") ? 1 : 0 }}
          transition={{ duration: 0.6 }}
        />
      </svg>
      <AnimatePresence>
        {r.ja("bloqueia") && (
          <motion.span
            key="x"
            className="absolute left-[244px] top-[54px] grid h-6 w-6 place-items-center rounded-full bg-red-500 text-white shadow-lg"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 14 }}
          >
            <X className="h-3.5 w-3.5" />
          </motion.span>
        )}
      </AnimatePresence>
      <motion.div
        className="absolute left-[274px] top-[20px] flex w-[96px] flex-col items-center gap-1 text-muted-foreground"
        initial={false}
        animate={{ opacity: r.ja("bloqueia") ? 0.4 : 1 }}
        transition={{ duration: 0.4 }}
      >
        <Cloud className="h-12 w-12" strokeWidth={1.4} />
        <span className="text-center text-[9px] font-medium leading-tight">
          site de conversão
          <span className="block">na internet</span>
        </span>
      </motion.div>

      {/* o selo do fim */}
      <AnimatePresence>
        {r.ja("fim") && (
          <motion.div
            key="selo"
            className="absolute bottom-[10px] right-[10px] flex items-center gap-1.5 rounded-full bg-success px-3 py-1.5 text-[10px] font-semibold text-white shadow-lg"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 20 }}
          >
            <ShieldCheck className="h-3.5 w-3.5" /> Nada foi enviado
          </motion.div>
        )}
      </AnimatePresence>
    </Palco>
  );
}

/* ————— Estrutura 1. Marcar o status de cada um e enviar ————— */

const ROTEIRO_ESTRUTURA: Passo[] = [
  { id: "inicio", ms: 700, cursor: [200, 150] },
  { id: "vai-1", ms: 450, cursor: [137, 56] },
  { id: "marca-1", ms: 550, clica: true },
  { id: "vai-2", ms: 400, cursor: [197, 94] },
  { id: "marca-2", ms: 550, clica: true },
  { id: "vai-3", ms: 400, cursor: [137, 132] },
  { id: "marca-3", ms: 550, clica: true },
  { id: "vai-envia", ms: 450, cursor: [330, 190] },
  { id: "envia", ms: 500, clica: true },
  { id: "enviado", ms: 2600 },
];

/** A cor do status marcado, no mesmo espírito dos botões de status da tela de verdade. */
const COR_DO_STATUS_MINI: Record<string, string> = {
  ADM: "border-primary bg-primary text-primary-foreground",
  FOLGA: "border-sky-600 bg-sky-600 text-white",
  "À DISPOSIÇÃO": "border-emerald-600 bg-emerald-600 text-white",
};

function IlustracaoEstrutura() {
  const r = useRoteiro(ROTEIRO_ESTRUTURA);
  const linhas = [
    { nome: "Ana Souza", opcoes: ["ADM", "FOLGA", "FALTA"], escolha: 0, passo: "marca-1" },
    { nome: "Bruno Lima", opcoes: ["ADM", "FOLGA", "FALTA"], escolha: 1, passo: "marca-2" },
    {
      nome: "EXE0004",
      opcoes: ["À DISPOSIÇÃO", "OFICINA", "APOIO"],
      escolha: 0,
      passo: "marca-3",
      veiculo: true,
    },
  ];
  const marcados = linhas.filter((l) => r.ja(l.passo)).length;
  const enviou = r.ja("envia");
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        <div className="flex h-8 items-center gap-1.5 border-b border-border px-3">
          <ClipboardList className="h-3.5 w-3.5 text-primary" />
          <span className="text-[11px] font-semibold">Estrutura do dia</span>
          <span className="ml-auto rounded-full bg-secondary px-2 py-0.5 text-[9px] font-medium text-muted-foreground">
            Equipe 400AC
          </span>
        </div>
        {linhas.map((l, i) => (
          <div
            key={l.nome}
            className="absolute left-3 right-3 flex h-8 items-center gap-1 rounded-lg border border-border px-2"
            style={{ top: 40 + i * 38 }}
          >
            <span className="flex w-[84px] shrink-0 items-center gap-1 text-[10px] font-medium">
              {"veiculo" in l && <Truck className="h-3 w-3 shrink-0 text-muted-foreground" />}
              <span className="truncate">{l.nome}</span>
            </span>
            {l.opcoes.map((op, k) => {
              const marcado = r.ja(l.passo) && k === l.escolha;
              return (
                <span
                  key={op}
                  className={`grid h-5 w-[56px] place-items-center rounded-full border text-[7px] font-semibold transition-colors duration-300 ${
                    marcado
                      ? (COR_DO_STATUS_MINI[op] ?? "border-border")
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {op}
                </span>
              );
            })}
          </div>
        ))}
        <div className="absolute bottom-3 left-3 right-3 flex items-center">
          <span className="text-[9px] text-muted-foreground">{marcados} de 3 marcados</span>
          <span
            className={`ml-auto inline-flex h-7 items-center gap-1 rounded-md px-3 text-[10px] font-semibold transition-colors duration-300 ${
              marcados === 3
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-muted-foreground"
            }`}
          >
            <Send className="h-3 w-3" /> Enviar
          </span>
        </div>
        <AnimatePresence>
          {enviou && (
            <motion.div
              key="enviado"
              className="absolute bottom-[10px] right-[10px] flex items-center gap-1.5 rounded-full bg-success px-3 py-1.5 text-[10px] font-semibold text-white shadow-lg"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 20 }}
            >
              <Check className="h-3.5 w-3.5" /> Estrutura enviada
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— Estrutura 2. Quem sai da equipe volta para o projeto, e quem está com ele o puxa ————— */

const ROTEIRO_ESTRUTURA_RETIRADA: Passo[] = [
  { id: "inicio", ms: 700, cursor: [200, 170] },
  { id: "vai-marca", ms: 450, cursor: [66, 97] },
  { id: "marca", ms: 700, clica: true },
  { id: "vai-envia", ms: 450, cursor: [66, 190] },
  { id: "envia", ms: 900, clica: true },
  { id: "vai-add", ms: 900, cursor: [314, 148] },
  { id: "add", ms: 600, clica: true },
  { id: "fim", ms: 2400 },
];

/** Um veículo em miniatura, com o status embaixo. `fora` = o cinza de NÃO ESTÁ NA EQUIPE / SEM EQUIPE. */
function VeiculoMini({ nome, status, fora }: { nome: string; status: string; fora?: boolean }) {
  return (
    <div className="flex h-9 flex-col justify-center gap-0.5 rounded-lg border border-border bg-card px-1.5">
      <span className="flex items-center gap-1 text-[10px] font-medium">
        <Truck className="h-3 w-3 text-muted-foreground" /> {nome}
      </span>
      <span
        className={`block rounded-full text-center text-[7px] font-semibold leading-[14px] transition-colors duration-300 ${
          fora
            ? "bg-zinc-700 text-white dark:bg-zinc-300 dark:text-zinc-900"
            : "bg-emerald-600 text-white"
        }`}
      >
        {status}
      </span>
    </div>
  );
}

function IlustracaoEstruturaRetirada() {
  const r = useRoteiro(ROTEIRO_ESTRUTURA_RETIRADA);
  const marcou = r.ja("marca");
  const enviou = r.ja("envia");
  const naDireita = r.ja("add");
  const noMeio = enviou && !naDireita;
  const saindo = { opacity: 0, x: 30 };
  const entrando = { opacity: 0, x: -40 };
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        {/* a equipe de quem marca */}
        <div className="absolute left-[10px] top-[10px] w-[112px]">
          <p className="mb-1.5 text-[9px] font-semibold text-muted-foreground">Sua equipe</p>
          <VeiculoMini nome="EXE0001" status="À DISPOSIÇÃO" />
          <div className="mt-1 h-9">
            <AnimatePresence>
              {!enviou && (
                <motion.div key="sai" exit={saindo} transition={{ duration: 0.35 }}>
                  <VeiculoMini
                    nome="EXE0004"
                    status={marcou ? "NÃO ESTÁ NA EQUIPE" : "À DISPOSIÇÃO"}
                    fora={marcou}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        <span
          className={`absolute bottom-3 left-[10px] inline-flex h-7 w-[112px] items-center justify-center gap-1 rounded-md text-[10px] font-semibold transition-colors duration-300 ${
            marcou ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
          }`}
        >
          <Send className="h-3 w-3" /> Enviar
        </span>

        {/* o projeto: quem está sem equipe, à vista de todas as equipes dele */}
        <div className="absolute left-[134px] top-[10px] h-[116px] w-[112px] rounded-lg border border-dashed border-border bg-secondary/30 p-1.5">
          <p className="text-[8px] font-semibold leading-tight text-muted-foreground">
            Projeto 400
            <span className="block">sem equipe</span>
          </p>
          <div className="mt-2 h-9">
            <AnimatePresence>
              {noMeio && (
                <motion.div
                  key="meio"
                  initial={entrando}
                  animate={{ opacity: 1, x: 0 }}
                  exit={saindo}
                  transition={{ duration: 0.35 }}
                >
                  <VeiculoMini nome="EXE0004" status="SEM EQUIPE" fora />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* a equipe que está com o veículo: puxa pelo Adicionar */}
        <div className="absolute left-[258px] top-[10px] w-[112px]">
          <p className="mb-1.5 text-[9px] font-semibold text-muted-foreground">Quem está com ele</p>
          <VeiculoMini nome="EXE0007" status="À DISPOSIÇÃO" />
          <div className="mt-1 h-9">
            <AnimatePresence>
              {naDireita && (
                <motion.div
                  key="direita"
                  initial={entrando}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.35 }}
                >
                  <VeiculoMini nome="EXE0004" status="À DISPOSIÇÃO" />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        <span className="absolute left-[258px] top-[134px] inline-flex h-7 w-[112px] items-center justify-center gap-1 rounded-md border border-border text-[10px] font-semibold">
          <Plus className="h-3 w-3" /> Adicionar
        </span>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* ————— Gantt (leva de 18/11/2026) ————— */

/*
 * Um Gantt em miniatura, desenhado aqui como as outras cenas (segue o tema e a paleta):
 * a barra de escalas, a grade dos dias com a linha vermelha de hoje e as linhas da
 * esquerda. As cores das barras são as do Gantt de verdade (`gantt.css`).
 */
const GANTT_COR = {
  pendente: "oklch(0.68 0.025 155)",
  andamento: "oklch(0.746 0.148 233)",
  erp: "oklch(0.62 0.16 230)",
  reforma: "oklch(0.78 0.15 75)",
} as const;
/** Onde começa o gráfico (à esquerda fica a lista), a primeira linha e a altura de cada uma. */
const G_X0 = 118;
const G_Y0 = 44;
const G_LINHA = 24;
const G_DIA = 18;
const G_DIAS = ["16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29"];

function TopoDoGantt({ escala }: { escala: "Dia" | "Semana" | "Mês" }) {
  return (
    <div className="absolute inset-x-0 top-0 flex h-[26px] items-center gap-1.5 border-b border-border px-2">
      <div className="flex rounded-md bg-secondary/60 p-0.5">
        {(["Dia", "Semana", "Mês"] as const).map((e) => (
          <span
            key={e}
            className={`rounded px-1.5 py-0.5 text-[8px] font-semibold ${e === escala ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            {e}
          </span>
        ))}
      </div>
      <span className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[8px] font-semibold text-muted-foreground">
        <CalendarCheck className="h-2.5 w-2.5" />
        Hoje
      </span>
    </div>
  );
}

/** A grade dos dias (escala Dia) com a coluna e a linha de hoje (18). */
function DiasDoGantt() {
  return (
    <>
      <div
        className="absolute right-0 top-[26px] flex h-[18px] border-b border-border"
        style={{ left: G_X0 }}
      >
        {G_DIAS.map((d) => (
          <span
            key={d}
            className={`grid shrink-0 place-items-center border-l border-border/60 text-[7px] ${d === "18" ? "bg-destructive/10 font-bold text-foreground" : "text-muted-foreground"}`}
            style={{ width: G_DIA }}
          >
            {d}
          </span>
        ))}
      </div>
      <div
        className="absolute bottom-0 top-[26px] w-px bg-destructive"
        style={{ left: G_X0 + 2.5 * G_DIA }}
      />
    </>
  );
}

/** Uma linha da lista da esquerda, com a linha fina da grade embaixo. */
function LinhaDoGanttMini({
  i,
  nome,
  projeto,
  aberto,
}: {
  i: number;
  nome: string;
  projeto?: boolean;
  aberto?: boolean;
}) {
  return (
    <motion.div
      initial={false}
      animate={{ top: G_Y0 + i * G_LINHA }}
      className="absolute inset-x-0 flex items-center border-b border-border/60 px-2"
      style={{ height: G_LINHA }}
    >
      <span
        className={`flex w-[110px] items-center gap-1 truncate text-[8.5px] ${projeto ? "font-bold" : "pl-3"}`}
      >
        {projeto && (
          <ChevronRight
            className={`h-2.5 w-2.5 shrink-0 text-muted-foreground transition-transform ${aberto ? "rotate-90" : ""}`}
          />
        )}
        {nome}
      </span>
    </motion.div>
  );
}

/** Uma barra do gráfico, em px a partir do começo do gráfico. */
function BarraMini({
  i,
  de,
  largura,
  cor,
  texto,
  className = "",
  children,
}: {
  i: number;
  de: number;
  largura: number;
  cor: string;
  texto: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <motion.div
      initial={false}
      animate={{ top: G_Y0 + i * G_LINHA + 5, left: G_X0 + de, width: largura }}
      transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
      className={`absolute flex items-center justify-center overflow-visible rounded-[5px] text-[7.5px] font-bold text-white ${className}`}
      style={{ height: G_LINHA - 10, background: cor }}
    >
      <span className="truncate px-1">{texto}</span>
      {children}
    </motion.div>
  );
}

const ROTEIRO_GANTT: Passo[] = [
  { id: "inicio", ms: 900, cursor: [260, 170] },
  { id: "vai-abrir", ms: 450, cursor: [12, 56] },
  { id: "abre", ms: 1800, clica: true },
  { id: "vai-mes", ms: 450, cursor: [91, 14] },
  { id: "mes", ms: 2400, clica: true },
];

/** Tela 1: a visão geral; abre um projeto (as tarefas embaixo) e troca para a escala Mês. */
function IlustracaoGantt() {
  const r = useRoteiro(ROTEIRO_GANTT);
  const aberto = r.ja("abre");
  const mes = r.ja("mes");
  /* As posições estão na escala Semana (52px por semana, a partir de 09/11). Na escala Mês
     (87px por mês, a partir de 01/11) o tempo encolhe: 8 dias a mais no começo e 0,39 da largura. */
  const x = (px: number) => (mes ? 23 + px * 0.39 : px);
  const k = mes ? 0.39 : 1;
  const semanas = ["09/11", "16/11", "23/11", "30/11", "07/12"];
  const meses = ["Novembro", "Dezembro", "Janeiro"];
  const linhas = [
    { id: "p1", nome: "Implantação do ERP", projeto: true, de: 10, ate: 236, cor: GANTT_COR.erp },
    ...(aberto
      ? [
          { id: "t1", nome: "Migrar clientes", de: 18, ate: 104, cor: GANTT_COR.andamento },
          { id: "t2", nome: "Configurar financeiro", de: 96, ate: 176, cor: GANTT_COR.pendente },
          { id: "t3", nome: "Treinar o time", de: 168, ate: 236, cor: GANTT_COR.pendente },
        ]
      : []),
    { id: "p2", nome: "Reforma da sede", projeto: true, de: 52, ate: 196, cor: GANTT_COR.reforma },
  ];
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        <TopoDoGantt escala={mes ? "Mês" : "Semana"} />
        <div
          className="absolute right-0 top-[26px] flex h-[18px] border-b border-border"
          style={{ left: G_X0 }}
        >
          {(mes ? meses : semanas).map((s) => (
            <span
              key={s}
              className="grid shrink-0 place-items-center border-l border-border/60 text-[7px] text-muted-foreground"
              style={{ width: mes ? 87 : 52 }}
            >
              {s}
            </span>
          ))}
        </div>
        <motion.div
          initial={false}
          animate={{ left: G_X0 + x(67) }}
          className="absolute bottom-0 top-[26px] w-px bg-destructive"
        />
        <AnimatePresence initial={false}>
          {linhas.map((l, i) => (
            <motion.div
              key={l.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.25, delay: l.projeto ? 0 : 0.08 * i }}
            >
              <LinhaDoGanttMini
                i={i}
                nome={l.nome}
                projeto={l.projeto}
                aberto={l.id === "p1" && aberto}
              />
              <BarraMini
                i={i}
                de={x(l.de)}
                largura={(l.ate - l.de) * k}
                cor={l.cor}
                texto={mes && !l.projeto ? "" : l.nome}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* A tarefa que se arrasta na tela 2: dia 5 a 10 (21/11 a 26/11), linha 2. */
const ARRASTO_X = G_X0 + 5 * G_DIA + 3 * G_DIA;
const ARRASTO_Y = G_Y0 + 2 * G_LINHA + G_LINHA / 2;

const ROTEIRO_GANTT_ARRASTAR: Passo[] = [
  { id: "inicio", ms: 800, cursor: [320, 186] },
  { id: "vai-barra", ms: 500, cursor: [ARRASTO_X, ARRASTO_Y] },
  { id: "pega", ms: 450, clica: true },
  { id: "um", ms: 650, cursor: [ARRASTO_X + G_DIA, ARRASTO_Y] },
  { id: "dois", ms: 1100, cursor: [ARRASTO_X + 2 * G_DIA, ARRASTO_Y] },
  { id: "solta", ms: 2700 },
];

/** Tela 2: arrasta a barra dois dias; ela anda de dia em dia, com o rótulo verde, e solta com Desfazer. */
function IlustracaoGanttArrastar() {
  const r = useRoteiro(ROTEIRO_GANTT_ARRASTAR);
  const passou = r.ja("dois") ? 2 : r.ja("um") ? 1 : 0;
  const arrastando = r.ja("pega") && !r.ja("solta");
  const soltou = r.ja("solta");
  const datas = ["21/11 → 26/11", "22/11 → 27/11", "23/11 → 28/11"];
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        <TopoDoGantt escala="Dia" />
        <DiasDoGantt />
        <LinhaDoGanttMini i={0} nome="Implantação do ERP" projeto aberto />
        <LinhaDoGanttMini i={1} nome="Migrar clientes" />
        <LinhaDoGanttMini i={2} nome="Configurar financeiro" />
        <LinhaDoGanttMini i={3} nome="Treinar o time" />
        <BarraMini
          i={0}
          de={0}
          largura={14 * G_DIA}
          cor={GANTT_COR.erp}
          texto="Implantação do ERP"
        />
        <BarraMini
          i={1}
          de={0}
          largura={7 * G_DIA}
          cor={GANTT_COR.andamento}
          texto="Migrar clientes"
        />
        <BarraMini
          i={2}
          de={(5 + passou) * G_DIA}
          largura={6 * G_DIA}
          cor={GANTT_COR.pendente}
          texto="Configurar financeiro"
          className={
            arrastando ? "shadow-[0_0_0_2px_rgb(0_0_0/0.18),0_6px_14px_-6px_rgb(0_0_0/0.5)]" : ""
          }
        >
          {arrastando && (
            <>
              <span className="absolute left-[3px] top-1/2 h-[60%] w-[3px] -translate-y-1/2 rounded-full bg-white/90 shadow" />
              <span className="absolute right-[3px] top-1/2 h-[60%] w-[3px] -translate-y-1/2 rounded-full bg-white/90 shadow" />
            </>
          )}
        </BarraMini>
        <BarraMini
          i={3}
          de={9 * G_DIA}
          largura={5 * G_DIA}
          cor={GANTT_COR.pendente}
          texto="Treinar o time"
        />
        <AnimatePresence>
          {arrastando && passou > 0 && (
            <motion.div
              key="rotulo"
              initial={{ opacity: 0, y: 4, left: G_X0 + (8 + passou) * G_DIA }}
              animate={{ opacity: 1, y: 0, left: G_X0 + (8 + passou) * G_DIA }}
              exit={{ opacity: 0 }}
              className="absolute top-[78px] z-30 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-1.5 py-0.5 text-[8px] font-semibold text-popover-foreground shadow-md"
            >
              {datas[passou]} <span className="text-muted-foreground">·</span>{" "}
              <span className="text-success">
                +{passou} {passou === 1 ? "dia" : "dias"}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {soltou && (
            <motion.div
              key="aviso"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute bottom-2 right-2 z-30 flex items-center gap-2 rounded-lg border border-border bg-popover px-2 py-1.5 text-[8px] shadow-lg"
            >
              <span className="font-medium">Prazo de "Configurar financeiro": 26/11 → 28/11</span>
              <span className="rounded border border-border px-1.5 py-0.5 font-bold">Desfazer</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}

/* Tela 3: A (dias 0–6) e B (dias 5–10). As bolinhas ficam fora da barra, nas pontas. */
const BOLINHA_FIM_A: readonly [number, number] = [
  G_X0 + 7 * G_DIA + 8,
  G_Y0 + G_LINHA + G_LINHA / 2,
];
const BOLINHA_INICIO_B: readonly [number, number] = [
  G_X0 + 5 * G_DIA - 8,
  G_Y0 + 2 * G_LINHA + G_LINHA / 2,
];

const ROTEIRO_GANTT_DEPENDENCIA: Passo[] = [
  { id: "inicio", ms: 800, cursor: [G_X0 + 60, BOLINHA_FIM_A[1]] },
  { id: "vai-fim", ms: 550, cursor: BOLINHA_FIM_A },
  { id: "liga-a", ms: 1200, clica: true },
  { id: "vai-inicio", ms: 650, cursor: BOLINHA_INICIO_B },
  { id: "liga-b", ms: 3000, clica: true },
];

/** Tela 3: liga o fim de uma tarefa ao início da outra; a seta aparece e a barra avisa o conflito. */
function IlustracaoGanttDependencia() {
  const r = useRoteiro(ROTEIRO_GANTT_DEPENDENCIA);
  const mostraA = r.ja("inicio") && !r.ja("liga-b");
  const escolheuA = r.ja("liga-a") && !r.ja("liga-b");
  const ligou = r.ja("liga-b");
  const fimA = G_X0 + 7 * G_DIA;
  const inicioB = G_X0 + 5 * G_DIA;
  const yA = BOLINHA_FIM_A[1];
  const yB = BOLINHA_INICIO_B[1];
  const caminho = `M ${fimA} ${yA} H ${fimA + 8} V ${yA + 12} H ${inicioB - 8} V ${yB} H ${inicioB - 2}`;
  const bolinha =
    "absolute z-20 h-[10px] w-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card shadow";
  return (
    <Palco w={380} h={216}>
      <div className={MOLDURA}>
        <TopoDoGantt escala="Dia" />
        <DiasDoGantt />
        <LinhaDoGanttMini i={0} nome="Implantação do ERP" projeto aberto />
        <LinhaDoGanttMini i={1} nome="Migrar clientes" />
        <LinhaDoGanttMini i={2} nome="Configurar financeiro" />
        <BarraMini
          i={0}
          de={0}
          largura={14 * G_DIA}
          cor={GANTT_COR.erp}
          texto="Implantação do ERP"
        />
        <BarraMini
          i={1}
          de={0}
          largura={7 * G_DIA}
          cor={GANTT_COR.andamento}
          texto="Migrar clientes"
        />
        <BarraMini
          i={2}
          de={5 * G_DIA}
          largura={6 * G_DIA}
          cor={GANTT_COR.pendente}
          texto={
            ligou ? (
              <>
                <TriangleAlert className="mr-0.5 inline h-2.5 w-2.5" />
                Configurar financeiro
              </>
            ) : (
              "Configurar financeiro"
            )
          }
          className={ligou ? "outline-2 outline-offset-2 outline-dashed outline-warning" : ""}
        />
        {mostraA && (
          <span
            className={`${bolinha} ${escolheuA ? "scale-125 bg-primary" : "bg-muted-foreground"}`}
            style={{ left: BOLINHA_FIM_A[0], top: BOLINHA_FIM_A[1] }}
          />
        )}
        {escolheuA && (
          <span
            className={`${bolinha} bg-muted-foreground`}
            style={{ left: BOLINHA_INICIO_B[0], top: BOLINHA_INICIO_B[1] }}
          />
        )}
        {ligou && (
          <svg className="pointer-events-none absolute inset-0 z-10" width="380" height="216">
            <motion.path
              d={caminho}
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth="1.6"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.5, ease: "easeOut" }}
            />
            <motion.path
              d={`M ${inicioB - 6} ${yB - 3.5} L ${inicioB} ${yB} L ${inicioB - 6} ${yB + 3.5} Z`}
              fill="var(--muted-foreground)"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.45 }}
            />
          </svg>
        )}
        <AnimatePresence>
          {escolheuA && (
            <motion.div
              key="passo"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute bottom-2 right-2 z-30 rounded-lg border border-border bg-popover px-2 py-1.5 text-[8px] font-medium shadow-lg"
            >
              Agora clique na bolinha do INÍCIO da tarefa que vai esperar.
            </motion.div>
          )}
          {ligou && (
            <motion.div
              key="conflito"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6 }}
              className="absolute z-30 whitespace-nowrap rounded-md border border-border bg-popover px-1.5 py-0.5 text-[8px] font-semibold text-popover-foreground shadow-md"
              style={{ left: G_X0 + 2 * G_DIA, top: yB + 15 }}
            >
              <TriangleAlert className="mr-1 inline h-2.5 w-2.5 text-warning" />
              Começa antes de "Migrar clientes" terminar
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <Cursor r={r} />
    </Palco>
  );
}
