import type { ReactNode } from 'react';

// 웹 AI 연결 화면 공통 틀 — 로그인 화면과 같은 배경·카드(앱 셸 없음, 카드 최대폭 500px)

export function ConsentShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-page-bg p-4 md:p-5">
      <div className="flex w-full max-w-[500px] flex-col gap-5">
        <p className="text-center font-serif text-[32px] font-light tracking-[0.24em] text-foreground">CLIO</p>
        <section className="flex flex-col gap-5 rounded-2xl border border-border bg-white px-6 py-8 shadow-sm md:px-8">
          <h1 className="text-[20px] font-semibold text-foreground">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  );
}
