'use client';

import { useMemo, useState } from 'react';
import { ALL_TAB, buildListTabs, type ListTabItem } from '@/lib/documents/document-list-tabs';

/** 문서 목록 '종류 > 작성자' 탭 선택 상태 — 집계·거르기는 lib/documents/document-list-tabs 가 한다. */
export function useDocumentListTabs<T extends ListTabItem>(docs: T[]) {
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_TAB);
  const [selectedAuthor, setSelectedAuthor] = useState<string>(ALL_TAB);
  const tabs = useMemo(() => buildListTabs(docs, selectedCategory, selectedAuthor), [docs, selectedCategory, selectedAuthor]);

  return {
    ...tabs,
    isFiltered: tabs.category !== ALL_TAB || tabs.author !== ALL_TAB,
    // 종류를 바꾸면 작성자는 전체부터 — 종류마다 작성자 구성이 다르다
    selectCategory: (label: string) => { setSelectedCategory(label); setSelectedAuthor(ALL_TAB); },
    selectAuthor: setSelectedAuthor,
  };
}
