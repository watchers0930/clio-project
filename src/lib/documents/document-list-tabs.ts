import { resolveDocumentTemplate, type TemplateResolutionInput } from '@/lib/templates/resolve-document-template';

/**
 * 문서 목록의 '종류 > 작성자' 탭 — 분류 이름 판정과 탭 집계·거르기. 순수 모듈(서버·화면 공용).
 * 분류는 표시 전용이다. 다운로드·입력 편집기 판정은 목록 항목의 template(DB 양식 이름)을 그대로 쓴다.
 */
export const ALL_TAB = '전체';
export const OTHER_CATEGORY = '기타';
export const UNKNOWN_AUTHOR = '작성자 미상';

/**
 * 문서의 분류 이름. 빌트인 양식(주간업무·품의서 등)은 DB templates 에 없어 조인 이름이 비므로
 * '이 문서가 어떤 양식인가'의 단일 판정(resolveDocumentTemplate)으로 정한다. 커스텀 양식은 DB 이름, 판정 불가는 '기타'.
 */
export function documentCategoryLabel(doc: TemplateResolutionInput, dbTemplateName: string | null | undefined): string {
  const resolved = resolveDocumentTemplate(doc);
  if (resolved.kind === 'builtin') return resolved.name;
  if (resolved.kind === 'custom') return dbTemplateName?.trim() || OTHER_CATEGORY;
  return OTHER_CATEGORY;
}

export interface ListTabItem {
  category?: string | null;
  author?: string | null;
}

export interface ListTab {
  label: string;
  count: number;
}

const categoryOf = (doc: ListTabItem) => doc.category || OTHER_CATEGORY;
const authorOf = (doc: ListTabItem) => doc.author || UNKNOWN_AUTHOR;

/** 개수 많은 순(같으면 이름순) — 탭 순서가 새로고침마다 흔들리지 않게 */
function countTabs<T>(docs: T[], keyOf: (doc: T) => string): ListTab[] {
  const map = new Map<string, number>();
  for (const doc of docs) map.set(keyOf(doc), (map.get(keyOf(doc)) ?? 0) + 1);
  return Array.from(map, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));
}

/**
 * 선택한 종류·작성자로 탭과 보이는 문서를 만든다. 고른 탭이 목록에서 사라지면(삭제·새로고침) '전체'로 본다 —
 * 빈 화면에 갇히지 않게 하고, 선택·삭제가 '보이는 문서'만 대상으로 하도록 visible 을 함께 돌려준다.
 */
export function buildListTabs<T extends ListTabItem>(docs: T[], selectedCategory: string, selectedAuthor: string) {
  const categoryTabs = countTabs(docs, categoryOf);
  const category = categoryTabs.some((tab) => tab.label === selectedCategory) ? selectedCategory : ALL_TAB;
  const inCategory = category === ALL_TAB ? docs : docs.filter((doc) => categoryOf(doc) === category);

  const authorTabs = countTabs(inCategory, authorOf);
  const author = authorTabs.some((tab) => tab.label === selectedAuthor) ? selectedAuthor : ALL_TAB;
  const visible = author === ALL_TAB ? inCategory : inCategory.filter((doc) => authorOf(doc) === author);

  return { categoryTabs, authorTabs, category, author, inCategoryCount: inCategory.length, visible };
}
