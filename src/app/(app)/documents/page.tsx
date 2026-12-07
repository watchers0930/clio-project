'use client';

import { ShareLinkModal } from '@/components/documents/ShareLinkModal';
import { VersionPanel } from '@/components/documents/VersionPanel';
import { QualityCheckPanel } from '@/components/documents/QualityCheckPanel';
import { TodoExtractModal } from '@/components/meetings/TodoExtractModal';
import { SttModal } from '@/components/meetings/SttModal';
import { DocumentsPageHeader } from '@/components/documents/documents-page-header';
import { DocumentsListSection } from '@/components/documents/documents-list-section';
import { DocumentViewerModal } from '@/components/documents/document-viewer-modal';
import { NewDocumentModal } from '@/components/documents/new-document-modal';
import { ConfirmDialog } from '@/components/ui';
import { OpenDocParam } from '@/components/documents/use-open-doc-param';
import { Suspense } from 'react';
import {
  FONT_OPTIONS,
  statusColor,
  statusDot,
  useDocumentsPage,
} from '@/components/documents/use-documents-page';

export default function DocumentsPage() {
  const state = useDocumentsPage();

  if (state.loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-8 w-48 bg-border rounded-lg" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-40 bg-white rounded-2xl border border-border" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 pb-10">
      {/* ?openDoc= 처리 — useSearchParams 를 쓰므로 Suspense 안에(Next 권장) */}
      <Suspense fallback={null}>
        <OpenDocParam docs={state.docs} loading={state.loading} loadDocs={state.loadDocs} openDocModal={state.openDocModal} />
      </Suspense>
      <DocumentsPageHeader
        onOpenStt={() => state.setSttModalOpen(true)}
        onOpenCreate={state.openCreateModal}
      />

      <DocumentsListSection
        docs={state.docs}
        selectedDocIds={state.selectedDocIds}
        statusDot={statusDot}
        onToggleSelectAll={state.toggleSelectAll}
        onBulkDelete={state.handleBulkDelete}
        onDeleteAll={state.handleDeleteAll}
        onToggleDocSelect={state.toggleDocSelect}
        onOpenDocument={(doc) => {
          if (doc.status === '초안') state.openDocModal(doc);
          else state.router.push(`/documents/${doc.id}`);
        }}
        onDownload={state.handleDownload}
        onOpenShare={(doc) => {
          state.setShareDocId(doc.id);
          state.setShareDocTitle(doc.title);
        }}
        onOpenVersionPanel={state.openVersionPanel}
        onDelete={state.handleDelete}
        onOpenCreate={state.openCreateModal}
      />

      <DocumentViewerModal
        viewDoc={state.viewDoc}
        editTitle={state.editTitle}
        editContent={state.editContent}
        saving={state.saving}
        isEdited={state.isEdited}
        isDraft={state.isDraft}
        showViewerComments={state.showViewerComments}
        statusColor={statusColor}
        selectedFont={state.selectedFont}
        downloadFormat={state.downloadFormat}
        fontOptions={FONT_OPTIONS}
        downloadFormatOptions={state.downloadFormatOptions}
        onChangeTitle={state.setEditTitle}
        onChangeContent={state.setEditContent}
        onToggleComments={() => state.setShowViewerComments((value: boolean) => !value)}
        onRequestClose={state.handleViewerClose}
        onOpenShare={(doc) => {
          state.setShareDocId(doc.id);
          state.setShareDocTitle(doc.title);
        }}
        onOpenVersions={state.openVersionPanel}
        onReuseDocument={state.startReuseDocument}
        onSearchRelated={state.openSearchFromDocument}
        onOpenMemo={(doc) => state.router.push(`/memos?documentId=${encodeURIComponent(doc.id)}&documentTitle=${encodeURIComponent(doc.title)}`)}
        onOpenContractRisk={(doc) => state.router.push(`/contract-risk?source=${encodeURIComponent(doc.title)}`)}
        onSave={state.handleSave}
        onSaveInputs={state.handleSaveInputs}
        onComplete={state.handleComplete}
        onRevertToDraft={state.handleRevertToDraft}
        onChangeDownloadFormat={state.setDownloadFormat}
        onChangeSelectedFont={state.setSelectedFont}
        onDownload={state.handleViewerDownload}
        onOpenQualityCheck={state.setQualityCheckDocId}
        onOpenTodoExtract={() => {
          state.setTodoExtractInitial([]);
          state.setTodoExtractOpen(true);
        }}
        onCommentsReflected={() => {
          state.setShowViewerComments(false);
          // 반영으로 내용·수정 번호가 바뀌었다 — 저장 안 한 편집이 없으면 열린 문서를 새 값으로 다시 연다
          // (편집 중이면 그대로 두고, 저장 때 서버의 충돌 안내로 알린다)
          const openDoc = state.viewDoc;
          const keepEdits = state.isEdited;
          void state.loadDocs().then((list) => {
            const fresh = openDoc && !keepEdits ? list?.find((doc) => doc.id === openDoc.id) : undefined;
            if (fresh) state.openDocModal(fresh);
          });
        }}
      />

      <NewDocumentModal
        open={state.showModal}
        step={state.step}
        selectedTemplate={state.selectedTemplate}
        selectedFiles={state.selectedFiles}
        instructions={state.instructions}
        customStructure={state.customStructure}
        documentInputs={state.documentInputs}
        aiAssistEnabled={state.aiAssistEnabled}
        aiAssistPrompt={state.aiAssistPrompt}
        generating={state.generating}
        generatedDoc={state.generatedDoc}
        outputFormat={state.outputFormat}
        generatedDownloadUrl={state.generatedDownloadUrl}
        generatedDownloadMeta={state.generatedDownloadMeta}
        generatedOutline={state.generatedOutline}
        contractFormData={state.contractFormData}
        dateErrors={state.dateErrors}
        fileSearch={state.fileSearch}
        fileDeptFilter={state.fileDeptFilter}
        fileTypeFilter={state.fileTypeFilter}
        uploadingLocalFiles={state.uploadingLocalFiles}
        templates={state.templates}
        sourceFiles={state.sourceFiles}
        originDocumentId={state.originDocumentId}
        originContext={state.originContext}
        creationContextTitle={state.creationContextTitle}
        referenceDocId={state.referenceDocId}
        referenceDocuments={state.referenceDocuments}
        extractingFields={state.extractingFields}
        extractedFieldKeys={state.extractedFieldKeys}
        onSetReferenceDocId={state.setReferenceDocId}
        onExtractFieldsFromSources={state.extractFieldsFromSources}
        onClose={state.resetModal}
        onBack={() => {
          if (state.step === 1 || state.step === 5) state.resetModal();
          else state.setStep(state.step - 1);
        }}
        onNext={() => state.setStep(state.step + 1)}
        canNext={state.canNext()}
        onGenerate={state.handleGenerate}
        onOpenGeneratedDocument={(doc) => {
          state.openDocModal(doc);
          state.resetModal();
        }}
        onSetSelectedTemplate={state.selectTemplate}
        onToggleFile={state.toggleFile}
        onClearSelectedFiles={() => state.setSelectedFiles(new Set())}
        onSetInstructions={state.setInstructions}
        onSetCustomStructure={state.setCustomStructure}
        onSetDocumentInputs={state.setDocumentInputs}
        onSetAiAssistEnabled={state.setAiAssistEnabled}
        onSetAiAssistPrompt={state.setAiAssistPrompt}
        onSetOutputFormat={state.setOutputFormat}
        onSetContractFormData={(updater) => state.setContractFormData(updater)}
        onHandleDateInput={state.handleDateInput}
        onSetFileSearch={state.setFileSearch}
        onSetFileDeptFilter={state.setFileDeptFilter}
        onSetFileTypeFilter={state.setFileTypeFilter}
        onUploadLocalFiles={state.uploadLocalFiles}
        onDownloadGeneratedFile={state.handleDownloadGeneratedFile}
        onDownloadAiContext={state.handleDownloadAiContext}
      />

      {state.shareDocId && (
        <ShareLinkModal
          resourceId={state.shareDocId}
          resourceTitle={state.shareDocTitle}
          resourceType="document"
          onClose={() => state.setShareDocId(null)}
        />
      )}

      {state.versionPanelDocId && (
        <VersionPanel
          docId={state.versionPanelDocId}
          items={state.versionItems}
          loading={state.versionLoading}
          onClose={() => state.setVersionPanelDocId(null)}
          onCreateNewVersion={state.handleVersionNew}
          onDownload={(id, title) => {
            const rootTemplate = state.docs.find((item) => item.id === state.versionPanelDocId)?.template;
            if (state.handleVersionDownload(id, title, rootTemplate)) state.setVersionPanelDocId(null);
          }}
        />
      )}

      <SttModal
        isOpen={state.sttModalOpen}
        onClose={() => state.setSttModalOpen(false)}
        onDocumentCreated={(docId) => {
          state.setSttModalOpen(false);
          state.router.push(`/documents?openDoc=${encodeURIComponent(docId)}`);
        }}
      />

      {state.todoExtractOpen && state.viewDoc && (
        <TodoExtractModal
          isOpen={state.todoExtractOpen}
          onClose={() => state.setTodoExtractOpen(false)}
          documentId={state.viewDoc.id}
          documentTitle={state.viewDoc.title}
          initialTodos={state.todoExtractInitial}
          onSuccess={() => state.setTodoExtractOpen(false)}
        />
      )}

      {state.qualityCheckDocId && (
        <div className="fixed inset-y-0 right-0 z-50 w-96 shadow-2xl">
          <QualityCheckPanel
            documentId={state.qualityCheckDocId}
            onClose={() => state.setQualityCheckDocId(null)}
            autoRequest
          />
        </div>
      )}

      <ConfirmDialog
        open={state.confirmState.open}
        title={state.confirmState.title}
        description={state.confirmState.description}
        confirmLabel="확인"
        onConfirm={state.confirmState.onConfirm}
        onCancel={state.closeConfirm}
      />
    </div>
  );
}
