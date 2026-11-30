'use client';

import { useState, useSyncExternalStore } from 'react';
import { Check, Copy, AlertTriangle, Terminal } from 'lucide-react';
import { useToast } from '@/components/ui/toast';

// AI(Claude Code) 연결 안내 — 설계서 §12.1(리뷰 H2) 문구. 토큰 값은 여기 넣지 않는다(명령에는 변수 이름만).

const FALLBACK_ORIGIN = 'https://clioai.vercel.app';

// 지금 접속한 주소(운영·시험 배포) 기준. 서버 렌더·https 아닌 곳(로컬·앱 셸)은 운영 주소 — 하이드레이션 불일치 방지
const noopSubscribe = () => () => {};
function useMcpUrl(): string {
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => FALLBACK_ORIGIN);
  return `${origin.startsWith('https://') ? origin : FALLBACK_ORIGIN}/api/mcp`;
}

function CommandLine({ command }: { command: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('복사하지 못했습니다. 직접 선택해 복사해 주세요.');
    }
  };
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-secondary px-3 py-2">
      <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-foreground">{command}</code>
      <button type="button" onClick={() => void copy()} aria-label="명령 복사" className="shrink-0 rounded-md p-1 text-foreground-secondary hover:bg-white hover:text-foreground">
        {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
      </button>
    </div>
  );
}

export function AutologConnectGuide() {
  const url = useMcpUrl();
  const addCommand = `claude mcp add --scope user --transport http clio ${url} -H "Authorization: Bearer $CLIO_PAT"`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Terminal size={16} className="text-primary" />
        <h3 className="text-[14px] font-semibold text-foreground">AI 연결 안내 (Claude Code)</h3>
      </div>
      <ol className="flex flex-col gap-3 text-[13px] text-foreground-secondary">
        <li>1) 클리오 대화창이 아닌 <strong className="text-foreground">별도 터미널 창</strong>을 여세요.</li>
        <li className="flex flex-col gap-1.5">
          <span>2) 아래 명령을 입력한 뒤 발급받은 토큰을 붙여넣으세요(화면에 보이지 않습니다).</span>
          <CommandLine command="read -s CLIO_PAT" />
        </li>
        <li className="flex flex-col gap-1.5">
          <span>3) 클리오를 연결합니다.</span>
          <CommandLine command={addCommand} />
        </li>
        <li className="flex flex-col gap-1.5">
          <span>4) 토큰 변수를 지웁니다.</span>
          <CommandLine command="unset CLIO_PAT" />
        </li>
      </ol>
      <div className="flex gap-2.5 rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-[12px] leading-relaxed text-foreground-secondary">
        <span className="flex h-5 shrink-0 items-center"><AlertTriangle size={15} className="text-warning" /></span>
        <div className="flex flex-col gap-1">
          <p>Claude Code 대화 안에서 <code className="font-mono">!</code> 로 실행하지 마세요 — 대화 기록에 토큰이 남습니다.</p>
          <p><code className="font-mono">--scope project</code> 는 쓰지 마세요 — 저장소 파일에 토큰이 평문으로 저장됩니다.</p>
          <p>토큰은 <code className="font-mono">~/.claude.json</code> 에 평문으로 저장되니 PC 를 공유하지 마시고, 의심되면 위 목록에서 즉시 폐기하세요.</p>
        </div>
      </div>
      <p className="text-[12px] text-foreground-tertiary">연결 후 AI 에게 “오늘 한 작업 주간업무에 올려”라고 하면 이번 주 자동 주간업무 문서에 한 줄씩 기록됩니다.</p>
    </div>
  );
}
