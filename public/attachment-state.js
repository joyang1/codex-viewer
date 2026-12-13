export function mergeAttachmentBatch(current, pending, uploaded) {
  const batch = new Map(pending.map((entry, index) => [entry.id, uploaded[index]]));
  return current.map((entry) => {
    if (!batch.has(entry.id)) return entry;
    const next = batch.get(entry.id);
    if (!next?.path) return { ...entry, status: 'error', error: '服务器未返回文件路径，请移除后重新添加。' };
    return { ...entry, ...next, preview_url: entry.preview_url, status: 'ready', error: null };
  });
}

export function attachmentSubmissionError(attachments) {
  if (attachments.some((entry) => entry.status === 'uploading')) return '附件仍在上传中，请稍候再发送。';
  if (attachments.some((entry) => entry.status !== 'ready' || !entry.path)) return '有附件上传失败，请移除后重新添加。为避免遗漏文件，本次未发送。';
  return '';
}

export function attachmentTypeLabel(attachment) {
  if (attachment.mime_type === 'application/pdf' || /\.pdf$/i.test(attachment.original_name || attachment.name || '')) return 'PDF';
  return attachment.kind === 'image' ? '图片' : '文件';
}

export function attachmentDeliveryLabel(attachment) {
  if (attachment.status === 'uploading') return '正在上传…';
  if (attachment.status === 'error') return attachment.error || '上传失败，请重新添加';
  return '已添加到当前输入';
}
