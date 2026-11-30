'use client';

import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';

/** 필드의 group 이름별로 묶는다(처음 나온 순서 유지). group 이 없는 필드는 빈 이름 묶음. */
export function groupTemplateFields(fields: TemplateFieldDefinition[]) {
  const groups: { name: string; fields: TemplateFieldDefinition[] }[] = [];
  for (const field of fields) {
    const name = field.group ?? '';
    const existing = groups.find((group) => group.name === name);
    if (existing) existing.fields.push(field);
    else groups.push({ name, fields: [field] });
  }
  return groups;
}

interface TemplateFieldSectionsProps {
  fields: TemplateFieldDefinition[];
  renderField: (field: TemplateFieldDefinition) => React.ReactNode;
}

/**
 * 섹션별 입력 칸 — 섹션 사이 20px, 제목↔칸 10px, 칸 사이 12px.
 * 간격은 gap 으로만 준다(앱 전역 `* {margin:0}` 때문에 margin 유틸은 0이 된다).
 */
export function TemplateFieldSections({ fields, renderField }: TemplateFieldSectionsProps) {
  return (
    <div className="flex flex-col gap-5">
      {groupTemplateFields(fields).map((group) => (
        <section key={group.name || '__default'} className="flex flex-col gap-2.5">
          {group.name && (
            <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
              {group.name}
            </h4>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{group.fields.map(renderField)}</div>
        </section>
      ))}
    </div>
  );
}
