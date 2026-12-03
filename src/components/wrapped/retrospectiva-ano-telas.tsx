import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "framer-motion";
import {
  Clock,
  Loader2,
  Megaphone,
  Moon,
  Network,
  PackageCheck,
  Pause,
  Sprout,
  Sunrise,
  Target,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useEscFecha } from "@/hooks/use-esc-fecha";
import { TravaScroll } from "@/components/trava-scroll";
import { useFluxo } from "@/lib/fluxo-store";
import { primeiroNome } from "@/integrations/iam/types";
import type { AvatarConfig } from "@/lib/avatar-3d";
import type { MeuAno, PessoaDoTop } from "@/lib/retrospectiva-ano.functions";
import type { Gesto } from "@/components/rv/poses-de-reacao";
import { avisarMuralPublicado, ehErroDeMuralInativo, MSG_MURAL_INATIVO } from "@/lib/mural-cliente";
import {
  CORES,
  MANROPE,
  SORA,
  caminhoDoAnel,
  desenharCartao,
  geometriaDosAneis,
  svgDoIcone,
} from "@/components/wrapped/cartao-do-ano-imagem";

/*
 * As telas da Retrospectiva do ano (02/12/2026).
 *
 * Identidade Plantsil: o verde da mata, o dourado e o creme da logo, e as cores dos ipês. A
 * assinatura são os ANÉIS DE CRESCIMENTO: o ano da pessoa desenhado como os anéis de uma árvore,
 * um por mês, mais grosso quanto mais tarefas. Eles abrem a retrospectiva e voltam no cartão final.
 *
 * O avatar da pessoa acompanha cada tela com um gesto e um balão de fala. Stories com barrinhas:
 * toque avança (o terço esquerdo volta) e SEGURAR pausa. Cada tela só entra se houver número
 * para ela. Na prévia (`previa`), o "Postar no mural" não posta.
 */

const AvatarDoWrapped = lazy(() => import("@/components/wrapped/wrapped-avatar"));

const DURACAO_MS = 7000;
const SEGURAR_MS = 180;
const C = CORES;

/** O tema de cada tela: o campo de cor, a cor do texto e o destaque. */
type Tema = { fundo: string; texto: string; destaque: string };
const TEMAS = {
  mata: { fundo: C.mata, texto: C.creme, destaque: C.ouro },
  folha: { fundo: C.folha, texto: C.creme, destaque: C.ouro },
  ouro: { fundo: C.ouro, texto: C.tinta, destaque: C.mata },
  ipe: { fundo: C.ipe, texto: C.creme, destaque: C.ouro },
  terra: { fundo: C.terra, texto: C.creme, destaque: C.ouro },
  eucalipto: { fundo: C.eucalipto, texto: C.creme, destaque: C.ouro },
  noite: { fundo: C.noite, texto: C.creme, destaque: C.ouro },
} satisfies Record<string, Tema>;

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const ORDEM_DA_SEMANA = [1, 2, 3, 4, 5, 6, 0];
const SIGLAS = ["D", "S", "T", "Q", "Q", "S", "S"];
const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const MESES_LONGOS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

type Tela = {
  id: string;
  etiqueta: string;
  tema: Tema;
  gesto: Gesto;
  /** O que o avatar fala no balão. */
  fala: string;
  duracao?: number;
  conteudo: React.ReactNode;
};

export default function TelasDoAno({
  ano,
  previa,
  aoFechar,
}: {
  ano: number;
  previa: boolean;
  aoFechar: () => void;
}) {
  const { currentUser } = useFluxo();
  const [dados, setDados] = useState<MeuAno | null>(null);
  const [avatar, setAvatar] = useState<AvatarConfig | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEscFecha(true, aoFechar);

  useEffect(() => {
    let vivo = true;
    import("@/lib/retrospectiva-ano.functions")
      .then((m) => m.meuAno({ data: { ano } }))
      .then((d) => vivo && setDados(d))
      .catch((e: unknown) => {
        console.warn("retrospectiva: não deu para carregar o ano", e);
        if (vivo) setErro((e as Error)?.message || "Não deu para montar o seu ano agora.");
      });
    import("@/lib/avatar-3d")
      .then(async (lib) => (await lib.carregarMeuAvatar()) ?? lib.AVATAR_EM_BRANCO)
      .catch(async (e: unknown) => {
        console.warn("retrospectiva: não deu para carregar o avatar", e);
        return (await import("@/lib/avatar-3d")).AVATAR_EM_BRANCO;
      })
      .then((a) => vivo && setAvatar(a));
    return () => {
      vivo = false;
    };
  }, [ano]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[480] select-none overflow-hidden"
      style={{ background: C.mata, color: C.creme, fontFamily: MANROPE }}
      role="dialog"
      aria-modal="true"
      aria-label={`Sua retrospectiva ${ano} no CONECTA`}
    >
      <TravaScroll />
      {dados ? (
        <Sequencia
          dados={dados}
          avatar={avatar}
          nome={primeiroNome(currentUser.name ?? "")}
          previa={previa}
          aoFechar={aoFechar}
        />
      ) : (
        <div className="relative flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
          <Fundo tema={TEMAS.mata} parado={false} />
          {erro ? (
            <div className="relative">
              <p className="max-w-sm text-lg font-semibold">{erro}</p>
              <button
                type="button"
                onClick={aoFechar}
                className="mt-5 rounded-full px-6 py-2.5 font-extrabold"
                style={{ background: C.creme, color: C.tinta }}
              >
                FECHAR
              </button>
            </div>
          ) : (
            <div className="relative flex flex-col items-center">
              <svg viewBox="-100 -100 200 200" className="h-40 w-40" aria-hidden>
                {[30, 50, 70, 90].map((r, i) => (
                  <motion.path
                    key={r}
                    d={caminhoDoAnel(r, i)}
                    fill="none"
                    stroke={i % 2 ? C.creme : C.ouro}
                    strokeWidth={6}
                    strokeLinecap="round"
                    initial={{ pathLength: 0, opacity: 0.2 }}
                    animate={{ pathLength: [0, 1, 1], opacity: [0.2, 1, 0.2] }}
                    transition={{ duration: 2.2, repeat: Infinity, delay: i * 0.25 }}
                  />
                ))}
              </svg>
              <p
                className="mt-5 flex items-center gap-2 text-sm font-extrabold tracking-[0.2em]"
                style={{ color: C.ouro }}
              >
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> CONTANDO OS ANÉIS DO SEU
                ANO…
              </p>
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}

/* ————————————————— A sequência ————————————————— */

function Sequencia({
  dados,
  avatar,
  nome,
  previa,
  aoFechar,
}: {
  dados: MeuAno;
  avatar: AvatarConfig | null;
  nome: string;
  previa: boolean;
  aoFechar: () => void;
}) {
  const reduzir = !!useReducedMotion();
  const telas = useMemo(
    () => montarTelas(dados, nome, previa, aoFechar),
    [dados, nome, previa, aoFechar],
  );
  const [indice, setIndice] = useState(0);
  const [pausado, setPausado] = useState(false);
  const ultima = telas.length - 1;
  const tela = telas[Math.min(indice, ultima)]!;
  const duracao = tela.duracao ?? DURACAO_MS;
  const naUltima = indice >= ultima;
  const progresso = useMotionValue(0);

  const avancar = useCallback(() => setIndice((i) => Math.min(i + 1, ultima)), [ultima]);
  const voltar = useCallback(() => setIndice((i) => Math.max(i - 1, 0)), []);

  /* O relógio da tela: anda só sem pausa e com a aba visível. Vai num MotionValue para a barra
     andar sem re-renderizar a tela (e o avatar 3D) a cada quadro. */
  const pausadoRef = useRef(pausado);
  pausadoRef.current = pausado;
  useEffect(() => {
    progresso.set(naUltima ? 1 : 0);
    if (naUltima) return;
    let decorrido = 0;
    let antes = performance.now();
    let quadro = 0;
    const passo = (agora: number) => {
      // Teto de 100 ms por quadro: com a aba escondida o navegador para o rAF, e a volta não
      // pode contar o tempo inteiro fora (pularia a tela).
      if (!pausadoRef.current && !document.hidden) decorrido += Math.min(agora - antes, 100);
      antes = agora;
      const p = Math.min(1, decorrido / duracao);
      progresso.set(p);
      if (p >= 1) avancar();
      else quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [indice, naUltima, duracao, avancar, progresso]);

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        avancar();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        voltar();
      } else if (e.key === " ") {
        // Com um botão em foco, o espaço é dele (postar, fechar).
        if ((e.target as HTMLElement | null)?.closest?.("button,a,input,textarea")) return;
        e.preventDefault();
        setPausado((p) => !p);
      }
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [avancar, voltar]);

  /* Toque rápido navega; segurar pausa até soltar. */
  const segurando = useRef<{ timer: number; segurou: boolean } | null>(null);
  const aoApertar = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary) return;
    if ((e.target as HTMLElement).closest("button,a,[data-sem-toque]")) return;
    if (segurando.current) window.clearTimeout(segurando.current.timer);
    const timer = window.setTimeout(() => {
      // Só pausa se este ainda for o toque em curso (o dedo não saiu antes).
      if (segurando.current?.timer !== timer) return;
      segurando.current.segurou = true;
      setPausado(true);
    }, SEGURAR_MS);
    segurando.current = { timer, segurou: false };
  };
  const aoSoltar = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = segurando.current;
    segurando.current = null;
    if (!s) return;
    window.clearTimeout(s.timer);
    if (s.segurou) {
      setPausado(false);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX - r.left < r.width / 3) voltar();
    else avancar();
  };
  const aoCancelar = () => {
    const s = segurando.current;
    segurando.current = null;
    if (!s) return;
    window.clearTimeout(s.timer);
    if (s.segurou) setPausado(false);
  };

  const t = tela.tema;

  return (
    <div
      className="relative h-full w-full cursor-pointer touch-none"
      onPointerDown={aoApertar}
      onPointerUp={aoSoltar}
      onPointerCancel={aoCancelar}
      onPointerLeave={aoCancelar}
      onContextMenu={(e) => e.preventDefault()}
      style={{ color: t.texto }}
    >
      <AnimatePresence initial={false}>
        <motion.div
          key={tela.id}
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.7 }}
        >
          <Fundo tema={t} parado={reduzir || pausado} />
        </motion.div>
      </AnimatePresence>

      {/* Topo: barrinhas, marca, pausa e fechar. */}
      <div className="absolute inset-x-0 top-0 z-30 px-4 pt-3 md:px-8 md:pt-5">
        <div className="flex gap-1">
          {telas.map((x, i) => (
            <div
              key={x.id}
              className="h-[3px] flex-1 overflow-hidden rounded-full"
              style={{ background: `${t.texto}30` }}
            >
              {i < indice ? (
                <div className="h-full w-full" style={{ background: t.texto }} />
              ) : i === indice ? (
                <BarraDoTempo progresso={progresso} cor={t.texto} />
              ) : null}
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <span className="text-[11px] font-extrabold tracking-[0.22em]" style={{ opacity: 0.8 }}>
            CONECTA · {dados.ano}
          </span>
          {previa && (
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-extrabold tracking-[0.15em]"
              style={{ background: t.texto, color: t.fundo }}
            >
              PRÉVIA
            </span>
          )}
          <AnimatePresence>
            {pausado && (
              <motion.span
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="ml-auto flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-extrabold tracking-[0.15em]"
                style={{ background: `${t.texto}22` }}
              >
                <Pause className="h-3 w-3" aria-hidden /> PAUSADO
              </motion.span>
            )}
          </AnimatePresence>
          <button
            type="button"
            aria-label="Fechar"
            onClick={aoFechar}
            className={`${pausado ? "" : "ml-auto"} rounded-full p-1.5 transition hover:opacity-80`}
            style={{ background: `${t.texto}1f` }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative z-10 flex h-full flex-col pt-[4.5rem] md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,34vw)] md:items-center md:gap-6 md:px-14 md:pt-16">
        <div className="flex min-h-0 flex-1 items-center overflow-y-auto px-5 md:h-full md:px-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={tela.id}
              className="w-full max-w-[40rem] py-2"
              initial={reduzir ? { opacity: 0 } : { opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduzir ? { opacity: 0 } : { opacity: 0, y: -18 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            >
              <Etiqueta tema={t}>{tela.etiqueta}</Etiqueta>
              {tela.conteudo}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* O avatar com o balão de fala. No celular fica embaixo, no computador à direita. */}
        <div
          className={`pointer-events-none relative w-full shrink-0 transition-[height] duration-500 md:h-[82vh] ${
            naUltima ? "h-[19vh]" : "h-[27vh]"
          }`}
          aria-hidden
        >
          <div className="absolute inset-y-0 right-0 w-[52%] md:inset-x-0 md:bottom-0 md:top-[22%] md:w-full">
            {avatar && (
              <Suspense fallback={null}>
                <AvatarDoWrapped config={avatar} gesto={tela.gesto} chave={indice} />
              </Suspense>
            )}
          </div>
          <Balao key={tela.id} texto={tela.fala} />
        </div>
      </div>
    </div>
  );
}

function BarraDoTempo({ progresso, cor }: { progresso: MotionValue<number>; cor: string }) {
  const largura = useTransform(progresso, (v) => `${v * 100}%`);
  return <motion.div className="h-full" style={{ width: largura, background: cor }} />;
}

/** O balão de fala do avatar, escrito letra por letra. */
function Balao({ texto }: { texto: string }) {
  const reduzir = !!useReducedMotion();
  const [n, setN] = useState(reduzir ? texto.length : 0);
  useEffect(() => {
    if (reduzir) return;
    let id = 0;
    const inicio = window.setTimeout(() => {
      id = window.setInterval(() => {
        setN((x) => {
          if (x >= texto.length) {
            window.clearInterval(id);
            return x;
          }
          return x + 1;
        });
      }, 24);
    }, 650);
    return () => {
      window.clearTimeout(inicio);
      window.clearInterval(id);
    };
  }, [texto, reduzir]);
  return (
    <motion.div
      className="absolute left-4 top-2 max-w-[50%] md:left-auto md:right-[6%] md:top-[4%] md:max-w-[85%]"
      initial={{ opacity: 0, scale: 0.6, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ delay: 0.45, type: "spring", stiffness: 260, damping: 18 }}
      style={{ transformOrigin: "100% 100%" }}
    >
      <div
        className="relative rounded-[20px] px-4 py-3 text-[15px] font-bold leading-snug md:text-lg"
        style={{
          background: C.creme,
          color: C.tinta,
          boxShadow: "0 14px 30px -12px rgba(0,0,0,0.45)",
        }}
      >
        <span className="invisible">{texto}</span>
        <span className="absolute inset-0 px-4 py-3">{texto.slice(0, n)}</span>
        {/* O bico aponta para o avatar: à direita no celular, para baixo no computador. */}
        <span
          className="absolute -right-2 bottom-4 h-4 w-4 rotate-45 md:bottom-[-7px] md:left-1/2 md:right-auto md:-translate-x-1/2"
          style={{ background: C.creme }}
        />
      </div>
    </motion.div>
  );
}

/** O campo de cor da tela com anéis de árvore enormes ao fundo, girando devagar. */
function Fundo({ tema, parado }: { tema: Tema; parado: boolean }) {
  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{ background: tema.fundo }}
      aria-hidden
    >
      <motion.svg
        viewBox="-100 -100 200 200"
        className="absolute"
        style={{ width: "130vmax", height: "130vmax", left: "-55vmax", bottom: "-70vmax" }}
        animate={parado ? undefined : { rotate: 360 }}
        transition={{ duration: 240, repeat: Infinity, ease: "linear" }}
      >
        {Array.from({ length: 14 }, (_, i) => (
          <path
            key={i}
            d={caminhoDoAnel(10 + i * 6.4, i)}
            fill="none"
            stroke={tema.texto}
            strokeOpacity={0.07}
            strokeWidth={i % 3 === 0 ? 1.6 : 0.7}
          />
        ))}
      </motion.svg>
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 85% 10%, rgba(255,255,255,0.12), transparent 55%)",
        }}
      />
      <div
        className="absolute inset-0 opacity-[0.08] mix-blend-overlay"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")",
        }}
      />
    </div>
  );
}

/* ————————————————— Peças ————————————————— */

function Contador({ valor, formato }: { valor: number; formato?: (v: number) => string }) {
  const reduzir = !!useReducedMotion();
  const [v, setV] = useState(reduzir ? valor : 0);
  useEffect(() => {
    if (reduzir) {
      setV(valor);
      return;
    }
    const c = animate(0, valor, { duration: 1.6, ease: [0.16, 1, 0.3, 1], onUpdate: setV });
    return () => c.stop();
  }, [valor, reduzir]);
  return <>{formato ? formato(v) : Math.round(v).toLocaleString("pt-BR")}</>;
}

function Etiqueta({ tema, children }: { tema: Tema; children: React.ReactNode }) {
  return (
    <p
      className="mb-3 flex items-center gap-2 text-xs font-extrabold tracking-[0.2em] md:text-sm"
      style={{ color: tema.destaque }}
    >
      <span className="h-2 w-2 rotate-45" style={{ background: tema.destaque }} />
      {children}
    </p>
  );
}

function Numero({
  children,
  tamanho = "g",
  cor,
}: {
  children: React.ReactNode;
  tamanho?: "g" | "m";
  cor?: string;
}) {
  return (
    <p
      className={`font-extrabold leading-[0.88] tabular-nums ${
        tamanho === "g" ? "text-[clamp(5rem,21vw,10.5rem)]" : "text-[clamp(3.4rem,14vw,6.5rem)]"
      }`}
      style={{ fontFamily: SORA, letterSpacing: "-0.055em", color: cor }}
    >
      {children}
    </p>
  );
}

const Titulo = ({ children }: { children: React.ReactNode }) => (
  <h2
    className="text-[clamp(1.75rem,6vw,3.1rem)] font-bold leading-[1.04]"
    style={{ fontFamily: SORA, letterSpacing: "-0.03em" }}
  >
    {children}
  </h2>
);
const Texto = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-3 max-w-xl text-base font-semibold leading-relaxed opacity-85 md:text-lg">
    {children}
  </p>
);

/** A "placa creme" da logo: onde moram as listas e os detalhes. */
function Placa({
  children,
  className = "",
  atraso = 0,
}: {
  children: React.ReactNode;
  className?: string;
  atraso?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: atraso, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={`rounded-[22px] p-4 md:p-5 ${className}`}
      style={{
        background: C.creme,
        color: C.tinta,
        boxShadow: "0 18px 40px -20px rgba(0,0,0,0.5)",
      }}
    >
      {children}
    </motion.div>
  );
}

const Rotulinho = ({ children, cor }: { children: React.ReactNode; cor?: string }) => (
  <p
    className="text-[10px] font-extrabold tracking-[0.16em] md:text-[11px]"
    style={{ color: cor, opacity: cor ? 1 : 0.6 }}
  >
    {children}
  </p>
);

function Stat({
  rotulo,
  valor,
  atraso,
}: {
  rotulo: string;
  valor: React.ReactNode;
  atraso: number;
}) {
  return (
    <Placa atraso={atraso} className="!p-3.5">
      <p
        className="text-[clamp(1.6rem,6.5vw,2.4rem)] font-extrabold leading-none tabular-nums"
        style={{ fontFamily: SORA, letterSpacing: "-0.04em" }}
      >
        {valor}
      </p>
      <div className="mt-1.5">
        <Rotulinho>{rotulo}</Rotulinho>
      </div>
    </Placa>
  );
}

/** Ranking numa placa creme: o 1º com faixa dourada, os outros com barra proporcional. */
function Ranking({
  itens,
  valor,
  quebra = false,
}: {
  itens: { nome: string; n: number }[];
  valor: (n: number) => string;
  quebra?: boolean;
}) {
  const max = Math.max(1, ...itens.map((i) => i.n));
  return (
    <Placa atraso={0.2} className="mt-5 !p-2">
      <ol>
        {itens.map((p, i) => (
          <motion.li
            key={`${p.nome}-${i}`}
            initial={{ opacity: 0, x: -14 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.35 + i * 0.16, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-center gap-3 rounded-2xl px-3 py-2.5"
            style={i === 0 ? { background: C.ouro } : undefined}
          >
            <span
              className={`w-7 shrink-0 text-center font-extrabold tabular-nums ${i === 0 ? "text-2xl" : "text-lg opacity-50"}`}
              style={{ fontFamily: SORA }}
            >
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p
                className={`font-bold ${quebra ? "line-clamp-2 leading-snug" : "truncate"} ${i === 0 ? "text-[15px] md:text-lg" : "text-sm md:text-base"}`}
              >
                {p.nome}
              </p>
              {i > 0 && (
                <div
                  className="mt-1 h-1 overflow-hidden rounded-full"
                  style={{ background: `${C.tinta}14` }}
                >
                  <motion.div
                    className="h-full rounded-full"
                    style={{ background: C.folha }}
                    initial={{ width: 0 }}
                    animate={{ width: `${(p.n / max) * 100}%` }}
                    transition={{ delay: 0.5 + i * 0.16, duration: 0.8 }}
                  />
                </div>
              )}
            </div>
            <span className="shrink-0 text-xs font-extrabold tabular-nums opacity-75">
              {valor(p.n)}
            </span>
          </motion.li>
        ))}
      </ol>
    </Placa>
  );
}

function Barras({
  valores,
  rotulos,
  destaque,
  altura = "h-24",
  numeros = false,
}: {
  valores: number[];
  rotulos: (string | null)[];
  destaque: number;
  altura?: string;
  numeros?: boolean;
}) {
  const max = Math.max(1, ...valores);
  return (
    <div aria-hidden>
      <div className={`flex ${altura} items-end gap-[3px]`}>
        {valores.map((n, i) => (
          <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            {numeros && (
              <span className="text-[10px] font-extrabold tabular-nums opacity-70">{n}</span>
            )}
            <div className="flex w-full flex-1 items-end">
              <motion.div
                className="w-full rounded-t-md"
                style={{ background: i === destaque ? C.ouro : n > 0 ? C.folha : `${C.tinta}14` }}
                initial={{ height: 0 }}
                animate={{ height: `${Math.max(3, (n / max) * 100)}%` }}
                transition={{ delay: 0.25 + i * 0.03, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px]">
        {rotulos.map((r, i) => (
          <span
            key={i}
            className={`flex-1 text-center text-[10px] font-extrabold ${i === destaque ? "" : "opacity-45"}`}
          >
            {r ?? ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Anel de progresso (prazo, pack), com o traço torto dos anéis. */
function Medidor({ pct, tema, children }: { pct: number; tema: Tema; children: React.ReactNode }) {
  return (
    <div className="relative h-48 w-48 shrink-0 md:h-56 md:w-56">
      <svg viewBox="-100 -100 200 200" className="h-full w-full -rotate-90">
        <path
          d={caminhoDoAnel(78, 3)}
          fill="none"
          stroke={tema.texto}
          strokeOpacity={0.15}
          strokeWidth={14}
        />
        <motion.path
          d={caminhoDoAnel(78, 3)}
          fill="none"
          stroke={tema.destaque}
          strokeWidth={14}
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: Math.min(1, pct / 100) }}
          transition={{ delay: 0.3, duration: 1.6, ease: [0.16, 1, 0.3, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

/** A assinatura: o ano desenhado como os anéis de uma árvore, um por mês. */
function AneisDoAno({
  meses,
  porMes,
  ano,
  tamanho = "g",
  rotulos = true,
}: {
  meses: number[];
  porMes: number[];
  ano: number;
  tamanho?: "g" | "p";
  rotulos?: boolean;
}) {
  const { max, aneis } = geometriaDosAneis(meses, porMes);
  return (
    <div
      className={`relative ${tamanho === "g" ? "mx-auto w-[min(70vw,20rem)] md:mx-0" : "w-20 shrink-0"} aspect-square`}
    >
      <svg viewBox="-100 -100 200 200" className="h-full w-full overflow-visible">
        <circle
          r={24}
          fill={tamanho === "g" ? C.ouro : C.mata}
          fillOpacity={tamanho === "g" ? 0.18 : 1}
        />
        {aneis.map((a, i) => (
          <motion.path
            key={a.m}
            d={caminhoDoAnel(a.r, a.m)}
            fill="none"
            stroke={
              tamanho === "p"
                ? i % 2
                  ? C.mata
                  : C.folha
                : a.n === max
                  ? C.ouro
                  : i % 2
                    ? C.creme
                    : "#9FC7A8"
            }
            strokeOpacity={a.n === 0 ? 0.3 : 1}
            strokeWidth={a.g}
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ delay: 0.4 + i * 0.35, duration: 1.1, ease: [0.65, 0, 0.35, 1] }}
          />
        ))}
        {rotulos &&
          aneis.map((a, i) => (
            <motion.text
              key={`t${a.m}`}
              x={0}
              y={-a.r}
              dy={2.6}
              textAnchor="middle"
              fontSize={7}
              fontWeight={800}
              fill={C.tinta}
              style={{ fontFamily: MANROPE, letterSpacing: "0.08em" }}
              initial={{ opacity: 0 }}
              animate={{ opacity: a.g >= 7.5 ? 0.85 : 0 }}
              transition={{ delay: 0.9 + i * 0.35 }}
            >
              {MESES[a.m]}
            </motion.text>
          ))}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span
          className={`font-extrabold tabular-nums ${tamanho === "g" ? "text-2xl md:text-3xl" : "text-[10px]"}`}
          style={{
            fontFamily: SORA,
            color: tamanho === "g" ? C.ouro : C.creme,
            letterSpacing: "-0.03em",
          }}
        >
          {ano}
        </span>
      </div>
    </div>
  );
}

/* ————————————————— As contas ————————————————— */

const CONECTIVOS = new Set(["DA", "DE", "DO", "DAS", "DOS", "E"]);
/** "PRISCILA DE FATIMA RODRIGUES DA CONCEICAO" → "PRISCILA CONCEICAO". */
function nomeCurto(nome: string): string {
  const p = nome
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter((x) => !CONECTIVOS.has(x));
  return p.length <= 1 ? (p[0] ?? "") : `${p[0]} ${p[p.length - 1]}`;
}
const capitalizar = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);
const fmt = (n: number) => n.toLocaleString("pt-BR");
function duracaoCurta(min: number): string {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}min`;
  return r ? `${h}h${String(r).padStart(2, "0")}` : `${h}h`;
}
function prazoMedio(horas: number): string {
  if (horas < 24) return `${Math.max(1, Math.round(horas))}h`;
  const dias = horas / 24;
  return `${dias < 10 ? dias.toFixed(1).replace(".", ",") : Math.round(dias)} ${dias < 1.05 ? "dia" : "dias"}`;
}

function hojeIso(): string {
  return new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
}
function somaDias(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const diaDaSemana = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

type Persona = { id: string; nome: string; icone: LucideIcon; texto: string; tema: Tema };

function resumir(d: MeuAno) {
  const porSemana = Array<number>(7).fill(0);
  const porMes = Array<number>(12).fill(0);
  const porDia = new Map<string, number>();
  let melhor: { dia: string; n: number } | null = null;
  for (const l of d.dias) {
    porDia.set(l.dia, l.concluidas);
    porSemana[diaDaSemana(l.dia)] += l.concluidas;
    porMes[Number(l.dia.slice(5, 7)) - 1] += l.concluidas;
    if (!melhor || l.concluidas > melhor.n) melhor = { dia: l.dia, n: l.concluidas };
  }
  const maxSemana = Math.max(...porSemana);
  const diaTop = maxSemana > 0 ? porSemana.indexOf(maxSemana) : -1;

  const hoje = hojeIso();
  const fimDoAno = `${d.ano}-12-31`;
  const ultimoDia = hoje < fimDoAno ? hoje : fimDoAno;
  const primeiroDia = d.desde ?? d.dias[0]?.dia ?? ultimoDia;

  const primeiroMes = Number(primeiroDia.slice(5, 7)) - 1;
  const ultimoMes = Number(ultimoDia.slice(5, 7)) - 1;
  const meses = Array.from(
    { length: Math.max(1, ultimoMes - primeiroMes + 1) },
    (_, i) => primeiroMes + i,
  );
  const maxMes = Math.max(0, ...meses.map((m) => porMes[m]!));
  const mesTop = maxMes > 0 ? porMes.indexOf(maxMes) : -1;

  // Maior sequência de dias úteis com alguma conclusão (fim de semana vazio não quebra).
  let seq = 0;
  let maiorSequencia = 0;
  for (let dia = primeiroDia; dia <= ultimoDia; dia = somaDias(dia, 1)) {
    const n = porDia.get(dia) ?? 0;
    if (n > 0) seq += 1;
    else if (![0, 6].includes(diaDaSemana(dia))) seq = 0;
    if (seq > maiorSequencia) maiorSequencia = seq;
  }

  // Mapa: semanas de segunda a domingo, do começo da semana do primeiro dia até hoje.
  const recuo = (diaDaSemana(primeiroDia) + 6) % 7;
  const semanas: { dia: string; n: number | null }[][] = [];
  for (let dia = somaDias(primeiroDia, -recuo); dia <= ultimoDia; dia = somaDias(dia, 7)) {
    semanas.push(
      Array.from({ length: 7 }, (_, i) => {
        const x = somaDias(dia, i);
        return { dia: x, n: x < primeiroDia || x > ultimoDia ? null : (porDia.get(x) ?? 0) };
      }),
    );
  }

  const maxHora = Math.max(...d.porHora);
  const horaTop = maxHora > 0 ? d.porHora.indexOf(maxHora) : -1;
  const soma = (de: number, ate: number) => d.porHora.slice(de, ate).reduce((s, n) => s + n, 0);
  const cedo = d.concluidas ? soma(5, 9) : 0;
  const tarde = d.concluidas ? soma(18, 24) + soma(0, 5) : 0;

  const pctPrazo = d.comPrazo >= 5 ? Math.round((d.noPrazo / d.comPrazo) * 100) : null;
  const minutosCronometrados = d.segundos / 60;
  const minutosTotais = minutosCronometrados + d.minutosEmReuniao + d.minutosDeFoco;
  const topPct =
    d.posicao && d.totalDePessoas >= 5
      ? Math.max(1, Math.ceil((d.posicao / d.totalDePessoas) * 100))
      : null;
  const pctDelegadas =
    d.delegadas >= 5 ? Math.round((d.delegadasConcluidas / d.delegadas) * 100) : null;

  return {
    porSemana,
    maxSemana,
    diaTop,
    melhor,
    porMes,
    meses,
    maxMes,
    mesTop,
    maiorSequencia,
    semanas,
    horaTop,
    maxHora,
    cedo,
    tarde,
    pctPrazo,
    minutosCronometrados,
    minutosTotais,
    topPct,
    pctDelegadas,
  };
}

type Resumo = ReturnType<typeof resumir>;

/** O perfil do ano: o traço em que a pessoa mais passou do "normal" (nota = quanto passou). */
function personaDoAno(d: MeuAno, s: Resumo): Persona {
  const c = Math.max(1, d.concluidas);
  const candidatos: [number, Persona][] = [
    [
      s.pctPrazo !== null && d.comPrazo >= 15 ? s.pctPrazo / 90 : 0,
      {
        id: "relogio",
        nome: "O RELÓGIO SUÍÇO",
        icone: Clock,
        texto: "Prazo combinado é prazo cumprido. Quem trabalha com você sabe que pode contar.",
        tema: TEMAS.noite,
      },
    ],
    [
      d.maiorSequenciaDePack / 10,
      {
        id: "pack",
        nome: "A MÁQUINA DO PACK",
        icone: PackageCheck,
        texto: "Dia após dia, pack fechado. Constância é o seu superpoder.",
        tema: TEMAS.folha,
      },
    ],
    [
      s.minutosCronometrados / 60 / 20,
      {
        id: "foco",
        nome: "MESTRE DO FOCO",
        icone: Target,
        texto: "Cronômetro ligado, notificação no mudo. Você sabe mergulhar no que importa.",
        tema: TEMAS.eucalipto,
      },
    ],
    [
      Math.max(d.mensagensEnviadas / 500, d.reunioes / 12, d.delegadas / 100),
      {
        id: "conector",
        nome: "O CONECTOR",
        icone: Network,
        texto:
          "Chat, reunião, tarefa distribuída: nada trava quando passa por você. Você é a ponte do time.",
        tema: TEMAS.ipe,
      },
    ],
    [
      d.concluidas >= 20 ? s.cedo / c / 0.35 : 0,
      {
        id: "madrugador",
        nome: "O MADRUGADOR",
        icone: Sunrise,
        texto: "Enquanto o café ainda passa, as suas tarefas já estão concluídas.",
        tema: TEMAS.terra,
      },
    ],
    [
      d.concluidas >= 20 ? s.tarde / c / 0.25 : 0,
      {
        id: "coruja",
        nome: "A CORUJA",
        icone: Moon,
        texto: "Quando todo mundo desliga, você fecha o dia com chave de ouro.",
        tema: TEMAS.noite,
      },
    ],
    [
      (s.melhor?.n ?? 0) / 15,
      {
        id: "maratonista",
        nome: "O MARATONISTA",
        icone: Zap,
        texto: "Tem dia que você resolve o que levaria uma semana. Quando engata, ninguém segura.",
        tema: TEMAS.terra,
      },
    ],
  ];
  const [nota, melhor] = candidatos.reduce((a, b) => (b[0] > a[0] ? b : a));
  if (nota >= 1) return melhor;
  return {
    id: "constante",
    nome: "O CONSTANTE",
    icone: Sprout,
    texto: "Passo a passo, sem alarde, sempre entregando. É assim que se constrói um ano bom.",
    tema: TEMAS.folha,
  };
}

function frasePeriodo(hora: number): string {
  if (hora < 5) return "na madrugada, quando o mundo dorme";
  if (hora < 9) return "logo cedo, antes de todo mundo";
  if (hora < 12) return "de manhã, com a cabeça fresca";
  if (hora < 14) return "na hora do almoço";
  if (hora < 18) return "à tarde, no embalo do expediente";
  return "à noite, fechando o dia";
}

const PRIORIDADE: Record<string, string> = {
  urgente: "URGENTE",
  alta: "ALTA",
  media: "MÉDIA",
  baixa: "BAIXA",
};

function montarTelas(d: MeuAno, nome: string, previa: boolean, aoFechar: () => void): Tela[] {
  const s = resumir(d);
  const persona = personaDoAno(d, s);
  const telas: Tela[] = [];
  const oi = nome ? capitalizar(nome) : "";

  /* 1. Abertura: os anéis do ano. */
  telas.push({
    id: "abertura",
    etiqueta: "RETROSPECTIVA",
    tema: TEMAS.mata,
    gesto: "acenar",
    fala: oi
      ? `Oi, ${oi}! Preparei um resumo do seu ano. Vem comigo!`
      : "Oi! Preparei um resumo do seu ano. Vem comigo!",
    duracao: 8000,
    conteudo: (
      <div>
        <Titulo>
          O seu {d.ano} em anéis.
          <span className="block opacity-60">Um para cada mês de CONECTA.</span>
        </Titulo>
        <div className="mt-5">
          <AneisDoAno meses={s.meses} porMes={s.porMes} ano={d.ano} />
        </div>
        {d.desde && (
          <Texto>
            Desde {ddmm(d.desde)}, {d.diasAtivos} {plural(d.diasAtivos, "dia", "dias")} de trabalho
            registrado. Quanto mais grosso o anel, mais tarefas naquele mês.
          </Texto>
        )}
      </div>
    ),
  });

  /* 2. O ano em números. */
  const stats: { rotulo: string; valor: React.ReactNode }[] = [
    {
      rotulo: plural(d.concluidas, "TAREFA CONCLUÍDA", "TAREFAS CONCLUÍDAS"),
      valor: <Contador valor={d.concluidas} />,
    },
  ];
  if (d.pontos) stats.push({ rotulo: "PONTOS", valor: <Contador valor={d.pontos} /> });
  if (d.diasAtivos) stats.push({ rotulo: "DIAS ATIVOS", valor: <Contador valor={d.diasAtivos} /> });
  if (s.minutosTotais >= 30)
    stats.push({ rotulo: "TEMPO REGISTRADO", valor: duracaoCurta(s.minutosTotais) });
  if (d.mensagensEnviadas)
    stats.push({ rotulo: "MENSAGENS", valor: <Contador valor={d.mensagensEnviadas} /> });
  if (d.delegadas)
    stats.push({
      rotulo: plural(d.delegadas, "TAREFA DELEGADA", "TAREFAS DELEGADAS"),
      valor: <Contador valor={d.delegadas} />,
    });
  if (d.reunioes)
    stats.push({
      rotulo: plural(d.reunioes, "REUNIÃO", "REUNIÕES"),
      valor: <Contador valor={d.reunioes} />,
    });
  if (d.comentarios)
    stats.push({
      rotulo: plural(d.comentarios, "COMENTÁRIO", "COMENTÁRIOS"),
      valor: <Contador valor={d.comentarios} />,
    });
  if (stats.length >= 4) {
    const seis = stats.slice(0, 6);
    telas.push({
      id: "numeros",
      etiqueta: "O ANO EM NÚMEROS",
      tema: TEMAS.ouro,
      gesto: "bora",
      fala: "Olha o tamanho desse ano! 👀",
      duracao: 8000,
      conteudo: (
        <div>
          <Titulo>
            Tudo o que você fez,
            <span className="block opacity-60">em {seis.length} números.</span>
          </Titulo>
          <div className="mt-5 grid grid-cols-2 gap-2.5 md:grid-cols-3">
            {seis.map((x, i) => (
              <Stat key={x.rotulo} rotulo={x.rotulo} valor={x.valor} atraso={0.2 + i * 0.1} />
            ))}
          </div>
        </div>
      ),
    });
  }

  /* 3. Tarefas: a primeira e a mais recente. */
  telas.push({
    id: "tarefas",
    etiqueta: "TAREFAS CONCLUÍDAS",
    tema: TEMAS.folha,
    gesto: "comemorar",
    fala: d.concluidas
      ? `${fmt(d.concluidas)} entregas! Parabéns, de verdade! 🎉`
      : "O seu primeiro check está chegando!",
    conteudo: (
      <div>
        <Numero cor={C.ouro}>
          <Contador valor={d.concluidas} />
        </Numero>
        <Texto>
          {d.altaPrioridade > 0
            ? `${fmt(d.altaPrioridade)} ${plural(d.altaPrioridade, "delas era", "delas eram")} de prioridade alta.`
            : "Uma por uma, o ano foi sendo construído."}
        </Texto>
        {d.primeira && (
          <Placa atraso={0.5} className="mt-5">
            <Rotulinho cor={C.folha}>A PRIMEIRA · {ddmm(d.primeira.dia)}</Rotulinho>
            <p className="mt-1 font-bold leading-snug">{d.primeira.titulo.toUpperCase()}</p>
            {d.ultima && d.ultima.titulo !== d.primeira.titulo && (
              <>
                <div className="my-3 h-px" style={{ background: `${C.tinta}18` }} />
                <Rotulinho cor={C.folha}>A MAIS RECENTE · {ddmm(d.ultima.dia)}</Rotulinho>
                <p className="mt-1 font-bold leading-snug">{d.ultima.titulo.toUpperCase()}</p>
              </>
            )}
          </Placa>
        )}
      </div>
    ),
  });

  /* 4. Ranking na empresa. */
  if (s.topPct !== null && s.topPct <= 50 && d.posicao) {
    const pos = d.posicao;
    telas.push({
      id: "ranking",
      etiqueta: "NA EMPRESA",
      tema: TEMAS.ouro,
      gesto: "trofeu",
      fala: pos <= 3 ? "PÓDIO! Você é referência! 🏆" : "Isso é coisa de time titular! 🏆",
      conteudo: (
        <div>
          <Numero cor={C.mata}>
            TOP <Contador valor={s.topPct} formato={(v) => `${Math.max(1, Math.round(v))}%`} />
          </Numero>
          <Texto>
            Você foi a {pos}ª pessoa que mais concluiu tarefas no CONECTA, entre {d.totalDePessoas}.
          </Texto>
          <Placa atraso={0.5} className="mt-5">
            <div className="relative h-2.5 rounded-full" style={{ background: `${C.tinta}14` }}>
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ background: C.folha }}
                initial={{ width: 0 }}
                animate={{ width: `${100 - (pos / d.totalDePessoas) * 100}%` }}
                transition={{ delay: 0.7, duration: 1.4, ease: [0.16, 1, 0.3, 1] }}
              />
            </div>
            <div className="mt-2 flex justify-between">
              <Rotulinho>{d.totalDePessoas}º LUGAR</Rotulinho>
              <Rotulinho cor={C.folha}>VOCÊ: {pos}º</Rotulinho>
              <Rotulinho>1º LUGAR</Rotulinho>
            </div>
          </Placa>
        </div>
      ),
    });
  }

  /* 5. Principais entregas. */
  if (d.destaques.length >= 2) {
    telas.push({
      id: "destaques",
      etiqueta: "PRINCIPAIS ENTREGAS",
      tema: TEMAS.ipe,
      gesto: "joinha",
      fala: "Essas aqui fizeram diferença de verdade. 👏",
      duracao: 10000,
      conteudo: (
        <div>
          <Titulo>As entregas que marcaram o seu ano.</Titulo>
          <Placa atraso={0.2} className="mt-5 !p-2">
            <ol>
              {d.destaques.map((t, i) => (
                <motion.li
                  key={`${t.titulo}-${i}`}
                  initial={{ opacity: 0, x: -14 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.35 + i * 0.18, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="flex gap-3 rounded-2xl px-3 py-2.5"
                  style={i === 0 ? { background: C.ouro } : undefined}
                >
                  <span
                    className={`w-6 shrink-0 text-center font-extrabold tabular-nums ${i === 0 ? "text-xl" : "text-base opacity-50"}`}
                    style={{ fontFamily: SORA }}
                  >
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`line-clamp-2 font-bold leading-snug ${i === 0 ? "text-[15px] md:text-base" : "text-sm"}`}
                    >
                      {t.titulo.toUpperCase()}
                    </p>
                    <Rotulinho>
                      {[
                        PRIORIDADE[t.prioridade] ?? t.prioridade.toUpperCase(),
                        t.pontos ? `${t.pontos} PTS` : null,
                        ddmm(t.dia),
                        t.projeto ? nomeDoProjeto(t.projeto) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Rotulinho>
                  </div>
                </motion.li>
              ))}
            </ol>
          </Placa>
        </div>
      ),
    });
  }

  /* 6. Velocidade: do pedido à entrega (só quando é motivo de orgulho). */
  if (d.horasParaConcluir !== null && d.horasParaConcluir <= 72) {
    const h = d.horasParaConcluir;
    telas.push({
      id: "velocidade",
      etiqueta: "VELOCIDADE",
      tema: TEMAS.terra,
      gesto: "bora",
      fala:
        h <= 24 ? "Pediu, tá feito! Que agilidade! ⚡" : "Rápido e caprichado. Assim que se faz!",
      conteudo: (
        <div>
          <Rotulinho cor={C.ouro}>DO PEDIDO À ENTREGA, EM MÉDIA</Rotulinho>
          <div className="mt-2">
            <Numero tamanho="m" cor={C.creme}>
              {prazoMedio(h)}
            </Numero>
          </div>
          <Texto>
            É o tempo médio entre uma tarefa ser criada e você concluir, sem contar pack e rotina.
          </Texto>
        </div>
      ),
    });
  }

  /* 7. Para onde foi o tempo. */
  if (s.minutosTotais >= 60) {
    const partes = [
      { rotulo: "CRONÔMETRO", min: s.minutosCronometrados, cor: C.ouro },
      { rotulo: "REUNIÕES", min: d.minutosEmReuniao, cor: C.creme },
      { rotulo: "FOCO", min: d.minutosDeFoco, cor: "#9FC7A8" },
    ].filter((p) => p.min >= 1);
    telas.push({
      id: "tempo",
      etiqueta: "PARA ONDE FOI O TEMPO",
      tema: TEMAS.eucalipto,
      gesto: "cafe",
      fala: "Quanto tempo dedicado! Valeu demais. ☕",
      duracao: d.topTempo.length ? 10000 : DURACAO_MS,
      conteudo: (
        <div>
          <Numero tamanho="m" cor={C.ouro}>
            {duracaoCurta(s.minutosTotais)}
          </Numero>
          <Texto>de trabalho registrado no CONECTA.</Texto>
          <div
            className="mt-4 flex h-3 overflow-hidden rounded-full"
            style={{ background: `${C.creme}22` }}
          >
            {partes.map((p, i) => (
              <motion.div
                key={p.rotulo}
                style={{ background: p.cor }}
                initial={{ width: 0 }}
                animate={{ width: `${(p.min / s.minutosTotais) * 100}%` }}
                transition={{ delay: 0.4 + i * 0.2, duration: 0.9 }}
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {partes.map((p) => (
              <span key={p.rotulo} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.cor }} />
                <Rotulinho>
                  {p.rotulo} {duracaoCurta(p.min).toUpperCase()}
                </Rotulinho>
              </span>
            ))}
          </div>
          {d.topTempo.length > 0 && (
            <>
              <p className="mt-5 text-sm font-bold opacity-85">
                As tarefas em que o seu cronômetro mais correu:
              </p>
              <Ranking
                itens={d.topTempo
                  .slice(0, 4)
                  .map((x) => ({ nome: x.titulo.toUpperCase(), n: x.segundos }))}
                valor={(n) => duracaoCurta(n / 60)}
                quebra
              />
            </>
          )}
        </div>
      ),
    });
  }

  /* 8. Mapa do ano. */
  if (d.dias.length >= 3) {
    const max = Math.max(1, ...d.dias.map((x) => x.concluidas));
    const mes = s.mesTop >= 0 ? MESES_LONGOS[s.mesTop]! : "";
    telas.push({
      id: "mapa",
      etiqueta: "DIA A DIA",
      tema: TEMAS.mata,
      gesto: "rindo",
      fala: mes ? `${capitalizar(mes)} foi brabo! 🔥` : "Que constância!",
      duracao: 8500,
      conteudo: (
        <div>
          <Titulo>
            {mes ? (
              <>
                {capitalizar(mes)} foi o seu mês.
                <span className="block opacity-60">
                  {s.maxMes} {plural(s.maxMes, "tarefa concluída", "tarefas concluídas")}.
                </span>
              </>
            ) : (
              "O seu ano, dia a dia."
            )}
          </Titulo>
          <Placa atraso={0.3} className="mt-5">
            <div
              className="grid gap-[3px]"
              style={{ gridTemplateColumns: `repeat(${s.semanas.length}, minmax(0, 1fr))` }}
              aria-hidden
            >
              {s.semanas.map((semana, c) => (
                <div key={c} className="grid grid-rows-7 gap-[3px]">
                  {semana.map((x, r) => {
                    const nivel = x.n === null ? -1 : x.n === 0 ? 0 : Math.ceil((x.n / max) * 4);
                    return (
                      <motion.div
                        key={x.dia}
                        className="aspect-square rounded-[4px]"
                        style={{
                          background:
                            nivel < 0
                              ? "transparent"
                              : nivel === 0
                                ? `${C.tinta}10`
                                : nivel === 4
                                  ? C.ouro
                                  : C.folha,
                          opacity: nivel <= 0 || nivel === 4 ? 1 : 0.35 + nivel * 0.2,
                        }}
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        transition={{ delay: 0.4 + c * 0.04 + r * 0.01, duration: 0.3 }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex justify-between">
              <Rotulinho>{s.meses.map((m) => MESES[m]).join(" · ")}</Rotulinho>
              <Rotulinho>CADA QUADRADO = 1 DIA</Rotulinho>
            </div>
          </Placa>
          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            {s.melhor && s.melhor.n > 1 && (
              <Stat
                rotulo={`DIA RECORDE · ${ddmm(s.melhor.dia)}`}
                valor={`${s.melhor.n} tarefas`}
                atraso={0.8}
              />
            )}
            {s.maiorSequencia >= 2 && (
              <Stat rotulo="DIAS ÚTEIS SEGUIDOS" valor={`${s.maiorSequencia} dias`} atraso={0.9} />
            )}
          </div>
        </div>
      ),
    });
  }

  /* 9. Ritmo: horário nobre e dia da semana. */
  if (s.horaTop >= 0 && d.concluidas >= 5) {
    telas.push({
      id: "ritmo",
      etiqueta: "O SEU RITMO",
      tema: TEMAS.noite,
      gesto: "cafe",
      fala: `Às ${s.horaTop}h ninguém te segura! ⚡`,
      duracao: 8500,
      conteudo: (
        <div>
          <Titulo>
            O seu horário nobre é {s.horaTop}h,
            <span className="block opacity-60">{frasePeriodo(s.horaTop)}.</span>
          </Titulo>
          <Placa atraso={0.3} className="mt-5">
            <Rotulinho cor={C.folha}>TAREFAS CONCLUÍDAS POR HORA</Rotulinho>
            <div className="mt-3">
              <Barras
                valores={d.porHora}
                rotulos={d.porHora.map((_, h) => (h % 6 === 0 ? `${h}h` : null))}
                destaque={s.horaTop}
                altura="h-20"
              />
            </div>
          </Placa>
          {s.diaTop >= 0 && (
            <Placa atraso={0.5} className="mt-2.5">
              <div className="flex items-baseline justify-between">
                <Rotulinho cor={C.folha}>DIA DA SEMANA MAIS FORTE</Rotulinho>
                <span className="font-extrabold" style={{ fontFamily: SORA }}>
                  {capitalizar(DIAS_DA_SEMANA[s.diaTop]!)}
                </span>
              </div>
              <div className="mt-3">
                <Barras
                  valores={ORDEM_DA_SEMANA.map((x) => s.porSemana[x]!)}
                  rotulos={ORDEM_DA_SEMANA.map((x) => SIGLAS[x]!)}
                  destaque={ORDEM_DA_SEMANA.indexOf(s.diaTop)}
                  altura="h-14"
                  numeros
                />
              </div>
            </Placa>
          )}
        </div>
      ),
    });
  }

  /* 10. Prazo — só para celebrar (60% ou mais). */
  if (s.pctPrazo !== null && s.pctPrazo >= 60) {
    const pct = s.pctPrazo;
    telas.push({
      id: "prazo",
      etiqueta: "NO PRAZO",
      tema: TEMAS.folha,
      gesto: "joinha",
      fala: "Palavra dada, entrega feita. 👏",
      conteudo: (
        <div className="flex flex-col gap-5 md:flex-row md:items-center">
          <Medidor pct={pct} tema={TEMAS.folha}>
            <p
              className="text-5xl font-extrabold tabular-nums"
              style={{ fontFamily: SORA, letterSpacing: "-0.05em" }}
            >
              <Contador valor={pct} formato={(v) => `${Math.round(v)}%`} />
            </p>
          </Medidor>
          <div>
            <Titulo>
              {pct >= 90
                ? "Pontualidade de relógio suíço."
                : pct >= 75
                  ? "Combinou, cumpriu."
                  : "Compromisso levado a sério."}
            </Titulo>
            <Texto>
              {fmt(d.noPrazo)} de {fmt(d.comPrazo)} tarefas com prazo foram entregues até o dia
              combinado.
            </Texto>
          </div>
        </div>
      ),
    });
  }

  /* 11. Projetos. */
  if (d.topProjetos.length && d.topProjetos[0]!.n >= 2) {
    telas.push({
      id: "projetos",
      etiqueta: "PROJETOS",
      tema: TEMAS.terra,
      gesto: "bora",
      fala: "Projeto andando é com você mesmo!",
      duracao: 8500,
      conteudo: (
        <div>
          <Titulo>Os projetos que mais receberam as suas entregas.</Titulo>
          <Ranking
            itens={d.topProjetos.map((p) => ({ nome: nomeDoProjeto(p.nome), n: p.n }))}
            valor={(n) => `${n} ${plural(n, "TAREFA", "TAREFAS")}`}
          />
        </div>
      ),
    });
  }

  /* 12. Chat. */
  if (d.topConversas.length >= 1) {
    const top1 = capitalizar(nomeCurto(d.topConversas[0]!.nome).split(" ")[0]!);
    telas.push({
      id: "chat",
      etiqueta: "TOP 5 DO CHAT",
      tema: TEMAS.eucalipto,
      gesto: "abraco",
      fala: `Você e ${top1} não param de conversar! 😄`,
      duracao: 9500,
      conteudo: (
        <div>
          <Titulo>
            {fmt(d.mensagensEnviadas)}{" "}
            {plural(d.mensagensEnviadas, "mensagem enviada", "mensagens enviadas")}.
            <span className="block opacity-60">Com quem você mais conversou:</span>
          </Titulo>
          <Ranking itens={paraRanking(d.topConversas)} valor={(n) => `${fmt(n)} msg`} />
        </div>
      ),
    });
  }

  /* 13. Equipe. */
  if (d.topParceiros.length >= 2) {
    telas.push({
      id: "parceiros",
      etiqueta: "A SUA EQUIPE",
      tema: TEMAS.ipe,
      gesto: "grupo",
      fala: "Trabalho em equipe é outro nível! 🤝",
      duracao: 9500,
      conteudo: (
        <div>
          <Titulo>
            Quem mais trocou tarefas com você.
            {s.pctDelegadas !== null && (
              <span className="block opacity-60">
                Das {fmt(d.delegadas)} que você passou, {s.pctDelegadas}% já estão concluídas.
              </span>
            )}
          </Titulo>
          <Ranking
            itens={paraRanking(d.topParceiros)}
            valor={(n) => `${fmt(n)} ${plural(n, "tarefa", "tarefas")}`}
          />
        </div>
      ),
    });
  }

  /* 14. Pack. */
  if (d.diasDePack > 0) {
    const pct = Math.round((d.packsFechados / d.diasDePack) * 100);
    telas.push({
      id: "pack",
      etiqueta: "PACK DO DIA",
      tema: TEMAS.folha,
      gesto: "trofeu",
      fala:
        d.maiorSequenciaDePack >= 5
          ? `${d.maiorSequenciaDePack} dias seguidos! Constância é tudo! 🏆`
          : "Pack fechado é dia ganho!",
      conteudo: (
        <div className="flex flex-col gap-5 md:flex-row md:items-center">
          <Medidor pct={pct} tema={TEMAS.folha}>
            <p
              className="text-5xl font-extrabold tabular-nums"
              style={{ fontFamily: SORA, letterSpacing: "-0.05em" }}
            >
              <Contador valor={d.packsFechados} />
            </p>
            <Rotulinho>DE {d.diasDePack} DIAS</Rotulinho>
          </Medidor>
          <div>
            <Titulo>Dias com o pack todo fechado.</Titulo>
            <Texto>
              {d.maiorSequenciaDePack >= 2
                ? `A sua maior sequência foi de ${d.maiorSequenciaDePack} dias seguidos com tudo entregue.`
                : "Em 2027, a meta é emendar uma sequência."}
            </Texto>
          </div>
        </div>
      ),
    });
  }

  /* 15. Mural. */
  const recebidos = d.agradecimentosRecebidos ?? 0;
  const dados = d.agradecimentosDados ?? 0;
  const reacoes = d.reacoesRecebidas ?? 0;
  if (recebidos + dados + reacoes >= 2) {
    const itens = (
      [
        [recebidos, "AGRADECIMENTO RECEBIDO", "AGRADECIMENTOS RECEBIDOS"],
        [dados, "AGRADECIMENTO DADO", "AGRADECIMENTOS DADOS"],
        [reacoes, "REAÇÃO NOS SEUS POSTS", "REAÇÕES NOS SEUS POSTS"],
      ] as const
    ).filter(([n]) => n > 0);
    telas.push({
      id: "mural",
      etiqueta: "MURAL",
      tema: TEMAS.terra,
      gesto: "obrigado",
      fala: "O time reconhece o seu trabalho! 💛",
      conteudo: (
        <div>
          <Titulo>
            {recebidos > 0
              ? "O seu trabalho foi notado."
              : "Quem reconhece o outro espalha energia boa."}
          </Titulo>
          <div className="mt-5 grid grid-cols-2 gap-2.5 md:grid-cols-3">
            {itens.map(([n, um, varios], i) => (
              <Stat
                key={um}
                rotulo={plural(n, um, varios)}
                valor={<Contador valor={n} />}
                atraso={0.2 + i * 0.1}
              />
            ))}
          </div>
        </div>
      ),
    });
  }

  /* 16. Perfil do ano. */
  const Icone = persona.icone;
  telas.push({
    id: "persona",
    etiqueta: `O SEU PERFIL EM ${d.ano}`,
    tema: persona.tema,
    gesto: "comemorar",
    fala: "Tcharam! Esse é você! 🎉",
    duracao: 8000,
    conteudo: (
      <div>
        <motion.div
          className="flex h-24 w-24 items-center justify-center rounded-[28px] md:h-28 md:w-28"
          style={{ background: C.ouro, color: C.tinta }}
          initial={{ scale: 0.3, opacity: 0, rotate: -20 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          transition={{ delay: 0.7, type: "spring", stiffness: 170, damping: 12 }}
        >
          <Icone className="h-12 w-12 md:h-14 md:w-14" strokeWidth={1.8} />
        </motion.div>
        <motion.h2
          className="mt-5 text-[clamp(2.8rem,11vw,5.6rem)] font-extrabold leading-[0.9]"
          style={{ fontFamily: SORA, letterSpacing: "-0.045em" }}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1.1, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        >
          {persona.nome}
        </motion.h2>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.6 }}>
          <Texto>{persona.texto}</Texto>
        </motion.div>
      </div>
    ),
  });

  /* 17. Cartão final. */
  telas.push({
    id: "resumo",
    etiqueta: "PARA GUARDAR",
    tema: TEMAS.mata,
    gesto: "comemorar",
    fala: "Obrigado por esse ano! Bora 2027! 🚀",
    conteudo: (
      <CartaoResumo d={d} s={s} persona={persona} nome={nome} previa={previa} aoFechar={aoFechar} />
    ),
  });

  return telas;
}

function paraRanking(lista: PessoaDoTop[]) {
  return lista.map((p) => ({ nome: nomeCurto(p.nome), n: p.n }));
}

/** "JUSTIFICATIVAS DIGITAIS — PONTO NO APP DO LÍDER + UNICO" → "JUSTIFICATIVAS DIGITAIS". */
function nomeDoProjeto(nome: string): string {
  return nome
    .split(/\s[—–-]\s/)[0]!
    .trim()
    .toUpperCase();
}

/* ————————————————— O cartão-resumo ————————————————— */

/* O "já postei" sobrevive a voltar e avançar as telas (o cartão remonta) e a reabrir o Meu ano:
   fica na memória desta aba e no navegador. */
const postadosNestaAba = new Set<number>();
const chaveDoPostado = (ano: number) => `fluxo:retrospectiva-postada:${ano}`;
function jaPostou(ano: number): boolean {
  if (postadosNestaAba.has(ano)) return true;
  try {
    return localStorage.getItem(chaveDoPostado(ano)) === "1";
  } catch {
    return false;
  }
}
function marcarPostado(ano: number): void {
  postadosNestaAba.add(ano);
  try {
    localStorage.setItem(chaveDoPostado(ano), "1");
  } catch {
    /* sem armazenamento: vale a memória da aba */
  }
}
/** "Postar de novo": quem apagou o post (ou quer mandar outro) solta o "já postei". */
function desmarcarPostado(ano: number): void {
  postadosNestaAba.delete(ano);
  try {
    localStorage.removeItem(chaveDoPostado(ano));
  } catch {
    /* sem armazenamento: valeu a memória da aba */
  }
}

/** A legenda do post com a imagem do cartão: o cartão já traz os números. */
function legendaDoCartao(d: MeuAno, persona: Persona): string {
  return `MEU ${d.ano} NO CONECTA 🌳\nPERFIL DO ANO: ${persona.nome}`;
}

function textoDoResumo(d: MeuAno, s: Resumo, persona: Persona): string {
  const linhas = [`MEU ${d.ano} NO CONECTA`, "", `PERFIL DO ANO: ${persona.nome}`];
  linhas.push(
    `✅ ${fmt(d.concluidas)} ${plural(d.concluidas, "TAREFA CONCLUÍDA", "TAREFAS CONCLUÍDAS")}`,
  );
  if (d.pontos) linhas.push(`⭐ ${fmt(d.pontos)} PONTOS`);
  if (s.topPct !== null && s.topPct <= 50) linhas.push(`🏆 TOP ${s.topPct}% DA EMPRESA`);
  if (s.pctPrazo !== null && s.pctPrazo >= 60) linhas.push(`⏰ ${s.pctPrazo}% NO PRAZO`);
  if (s.minutosTotais >= 60)
    linhas.push(`⏱️ ${duracaoCurta(s.minutosTotais).toUpperCase()} DE TRABALHO REGISTRADO`);
  if (s.horaTop >= 0 && d.concluidas >= 5) linhas.push(`🕒 HORÁRIO NOBRE: ${s.horaTop}H`);
  if (d.reunioes) linhas.push(`🎙️ ${d.reunioes} ${plural(d.reunioes, "REUNIÃO", "REUNIÕES")}`);
  if (d.diasDePack > 0)
    linhas.push(`📦 ${d.packsFechados} ${plural(d.packsFechados, "DIA", "DIAS")} DE PACK FECHADO`);
  return linhas.join("\n");
}

function CartaoResumo({
  d,
  s,
  persona,
  nome,
  previa,
  aoFechar,
}: {
  d: MeuAno;
  s: Resumo;
  persona: Persona;
  nome: string;
  previa: boolean;
  aoFechar: () => void;
}) {
  const [postando, setPostando] = useState(false);
  const [postado, setPostado] = useState(() => jaPostou(d.ano));
  const enviando = useRef(false);
  const cartaoRef = useRef<HTMLDivElement>(null);
  const Icone = persona.icone;
  const etiqueta = nome ? `${nome.toUpperCase()} · ${d.ano} NO CONECTA` : `${d.ano} NO CONECTA`;

  const itens: { rotulo: string; valor: string }[] = [
    { rotulo: "TAREFAS", valor: fmt(d.concluidas) },
  ];
  if (d.pontos) itens.push({ rotulo: "PONTOS", valor: fmt(d.pontos) });
  if (s.topPct !== null && s.topPct <= 50)
    itens.push({ rotulo: "DA EMPRESA", valor: `TOP ${s.topPct}%` });
  if (s.pctPrazo !== null && s.pctPrazo >= 60)
    itens.push({ rotulo: "NO PRAZO", valor: `${s.pctPrazo}%` });
  if (s.minutosTotais >= 60)
    itens.push({ rotulo: "REGISTRADO", valor: duracaoCurta(s.minutosTotais) });
  if (d.diasAtivos) itens.push({ rotulo: "DIAS ATIVOS", valor: String(d.diasAtivos) });
  if (s.horaTop >= 0 && d.concluidas >= 5)
    itens.push({ rotulo: "HORÁRIO NOBRE", valor: `${s.horaTop}h` });
  if (d.reunioes)
    itens.push({ rotulo: plural(d.reunioes, "REUNIÃO", "REUNIÕES"), valor: String(d.reunioes) });
  const seis = itens.slice(0, 6);
  const parceria = d.topParceiros[0] ?? d.topConversas[0];

  const postar = async () => {
    if (previa) {
      toast.info("Na prévia o botão não posta no mural.");
      return;
    }
    if (enviando.current || postado) return;
    enviando.current = true;
    setPostando(true);
    try {
      /* A imagem do cartão primeiro. Se não der para desenhar, sai o texto de antes: o post nunca
         fica vazio. */
      const imagem = await desenharCartao({
        ano: d.ano,
        etiqueta,
        perfil: persona.nome,
        iconeSvg: svgDoIcone(
          cartaoRef.current?.querySelector("[data-icone-persona]") ?? null,
          C.tinta,
        ),
        meses: s.meses,
        porMes: s.porMes,
        itens: seis,
        entrega: d.destaques[0] ? d.destaques[0].titulo.toUpperCase() : null,
        parceria: parceria
          ? {
              rotulo: d.topParceiros[0] ? "PARCERIA DO ANO" : "MAIS CONVERSOU COM",
              nome: nomeCurto(parceria.nome),
            }
          : null,
      }).catch((e: unknown) => {
        console.warn("retrospectiva: não deu para desenhar o cartão, vai só o texto", e);
        return null;
      });
      const { publicarNoMural, excluirPostDoMural } = await import("@/lib/mural.functions");
      const { id } = await publicarNoMural({
        data: imagem
          ? { tipo: "geral", texto: legendaDoCartao(d, persona), comFotos: true }
          : { tipo: "geral", texto: textoDoResumo(d, s, persona) },
      });
      if (imagem) {
        try {
          const { enviarAnexo } = await import("@/lib/anexo.functions");
          await enviarAnexo({
            data: {
              donoTipo: "mural",
              donoId: id,
              nome: `meu-${d.ano}-no-conecta.png`,
              tipoMime: "image/png",
              conteudo: imagem.dataUrl,
            },
          });
        } catch (e) {
          /* O post já existe e, sem a imagem, só tem a legenda: tira, e deixa tentar de novo. */
          console.warn("retrospectiva: a imagem do cartão não subiu", e);
          await excluirPostDoMural({ data: { id } }).catch(() => {});
          throw new Error("A imagem do cartão não subiu, então nada foi postado. Tente de novo.");
        }
      }
      setPostado(true);
      marcarPostado(d.ano);
      avisarMuralPublicado();
      toast.success("A sua retrospectiva foi para o mural 🎉");
    } catch (e) {
      console.warn("retrospectiva: não deu para postar no mural", e);
      toast.error(
        ehErroDeMuralInativo(e)
          ? MSG_MURAL_INATIVO
          : (e as Error)?.message || "Não deu para postar no mural agora.",
      );
    } finally {
      enviando.current = false;
      setPostando(false);
    }
  };

  return (
    <div className="cursor-default" data-sem-toque>
      <motion.div
        ref={cartaoRef}
        initial={{ opacity: 0, y: 20, rotate: -2 }}
        animate={{ opacity: 1, y: 0, rotate: 0 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        className="overflow-hidden rounded-[26px]"
        style={{
          background: C.creme,
          color: C.tinta,
          boxShadow: "0 30px 60px -24px rgba(0,0,0,0.6)",
        }}
      >
        <div className="flex items-center gap-4 px-5 pb-4 pt-5" style={{ background: C.ouro }}>
          <AneisDoAno meses={s.meses} porMes={s.porMes} ano={d.ano} tamanho="p" rotulos={false} />
          <div className="min-w-0">
            <Rotulinho>{etiqueta}</Rotulinho>
            <p
              className="mt-0.5 flex items-center gap-2 text-xl font-extrabold leading-tight md:text-2xl"
              style={{ fontFamily: SORA, letterSpacing: "-0.03em" }}
            >
              <Icone className="h-5 w-5 shrink-0" strokeWidth={2.2} data-icone-persona />{" "}
              {persona.nome}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-3">
          {seis.map((it, i) => (
            <motion.div
              key={it.rotulo}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3 + i * 0.07 }}
              className="border-b border-r px-4 py-3"
              style={{ borderColor: `${C.tinta}14` }}
            >
              <p
                className="text-xl font-extrabold tabular-nums md:text-2xl"
                style={{ fontFamily: SORA, letterSpacing: "-0.04em" }}
              >
                {it.valor}
              </p>
              <Rotulinho>{it.rotulo}</Rotulinho>
            </motion.div>
          ))}
        </div>
        <div className="grid md:grid-cols-2">
          {d.destaques[0] && (
            <div className="border-b px-5 py-3 md:border-r" style={{ borderColor: `${C.tinta}14` }}>
              <Rotulinho cor={C.folha}>MAIOR ENTREGA</Rotulinho>
              <p className="mt-0.5 line-clamp-1 text-sm font-bold">
                {d.destaques[0].titulo.toUpperCase()}
              </p>
            </div>
          )}
          {parceria && (
            <div className="border-b px-5 py-3" style={{ borderColor: `${C.tinta}14` }}>
              <Rotulinho cor={C.folha}>
                {d.topParceiros[0] ? "PARCERIA DO ANO" : "MAIS CONVERSOU COM"}
              </Rotulinho>
              <p className="mt-0.5 truncate text-sm font-bold">{nomeCurto(parceria.nome)}</p>
            </div>
          )}
        </div>
        <p className="px-5 py-2.5 text-[10px] font-extrabold tracking-[0.2em] opacity-50">
          PLANTSIL · CONECTA
        </p>
      </motion.div>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => void postar()}
          disabled={postando || postado}
          className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-extrabold transition hover:scale-[1.03] disabled:opacity-70 disabled:hover:scale-100"
          style={{ background: C.ouro, color: C.tinta }}
        >
          {postando ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Megaphone className="h-4 w-4" aria-hidden />
          )}
          {postado ? "POSTADO NO MURAL" : "POSTAR NO MURAL"}
        </button>
        {postado && (
          <button
            type="button"
            onClick={() => {
              desmarcarPostado(d.ano);
              setPostado(false);
            }}
            className="rounded-full px-3 py-2.5 text-xs font-extrabold opacity-70 transition hover:underline hover:opacity-100"
          >
            POSTAR DE NOVO
          </button>
        )}
        <button
          type="button"
          onClick={aoFechar}
          className="rounded-full border px-5 py-2.5 text-sm font-extrabold transition hover:bg-white/10"
          style={{ borderColor: `${C.creme}55` }}
        >
          FECHAR
        </button>
      </div>
    </div>
  );
}
