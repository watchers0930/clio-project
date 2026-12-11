export interface DocumentItem {
  id: string;
  title: string;
  template: string;
  templateId?: string | null;
  /** 목록 '종류' 탭 이름(표시 전용, 서버가 공용 양식 판정으로 정함). 판정·다운로드는 template 을 쓴다 */
  category?: string;
  /** 처음 만든 사람 이름(없으면 null) */
  author?: string | null;
  createdAt: string;
  status: '초안' | '완료';
  sourceCount: number;
  sourceFileIds?: string[];
  content?: string;
  versionNumber?: number;
  /** 저장 충돌 확인 기준(082 edit_version) — 불러올 때 본 번호 */
  editVersion?: number;
  parentId?: string | null;
  originDocumentId?: string | null;
  originContext?: string | null;
  outputFormat?: string | null;
  /** 저장 파일 확장자(소문자). 경로는 내려주지 않는다 */
  storageExt?: string | null;
}

export interface VersionItem {
  id: string;
  title: string;
  versionNumber: number;
  createdAt: string;
  status: string;
  createdBy: string;
  isCurrent: boolean;
  appliedComments?: {
    id: string;
    content: string;
    userName: string;
    appliedAt: string | null;
  }[];
}

export interface TemplateFile {
  id: string;
  name: string;
  type: string;
  size: string;
}

export interface TemplateItem {
  id: string;
  name: string;
  description: string;
  content?: string;
  templateMode?: 'html-template';
  templateHtml?: string;
  templateFile: TemplateFile | null;
  templateFields?: { key: string; label: string; type: 'text' | 'textarea' | 'date' | 'checkbox' | 'select'; required?: boolean; placeholder?: string; defaultValue?: string; autoFill?: 'user' | 'source' | 'document'; aiAssist?: boolean; options?: string[]; showWhen?: { field: string; equals?: string; notEquals?: string }; format?: 'currency' | 'phone' | 'integer'; group?: string }[];
  templateSections?: { key: string; title: string; prompt: string }[];
}

export interface SourceFile {
  id: string;
  name: string;
  type: string;
  department: string;
  size: string;
  uploadDate: string;
  status: string;
}
