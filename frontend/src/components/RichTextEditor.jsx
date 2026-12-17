import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import TextAlign from '@tiptap/extension-text-align';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import { API_BASE, getToken, resolveAssetUrl } from '../context/AuthContext';
import { validateLinkUrl } from '../lib/sanitizeHtml';
import '../styles/richText.css';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const PRESET_COLORS = [
  { label: 'Default Black', value: '#000000' },
  { label: 'CGHPI Brand Blue', value: '#0175a2' },
  { label: 'Muted Grey', value: '#5f6368' },
  { label: 'Crimson Alert', value: '#b42318' },
  { label: 'Forest Green', value: '#166534' },
  { label: 'Deep Navy', value: '#1e3a8a' },
];

/**
 * Client-side resize/compress for oversized JPG/PNG/WebP images before upload.
 */
async function prepareImageFile(file) {
  if (!file || !ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Only JPG, PNG, and WebP images are allowed.');
  }
  if (file.size <= 1.5 * 1024 * 1024) {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    if (scale === 1 && file.size <= MAX_UPLOAD_BYTES) {
      bitmap.close();
      return file;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close();

    const outType = file.type === 'image/png' ? 'image/webp' : file.type;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, outType, 0.86));
    if (blob && blob.size < file.size && blob.size <= MAX_UPLOAD_BYTES) {
      const ext = outType === 'image/webp' ? '.webp' : (outType === 'image/png' ? '.png' : '.jpg');
      const base = (file.name || 'image').replace(/\.[^.]+$/, '');
      return new File([blob], `${base}${ext}`, { type: outType });
    }
  } catch {
    // Fall back to original file validation if canvas resizing fails
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 5 MB upload limit even after compression.');
  }
  return file;
}

async function uploadEditorImage(rawFile) {
  const file = await prepareImageFile(rawFile);
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image must be 5 MB or smaller.');
  }
  const fd = new FormData();
  fd.append('images', file);
  const res = await fetch(`${API_BASE}/api/news/admin/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
    body: fd,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.urls?.[0]) {
    throw new Error(data.error || 'Image upload failed.');
  }
  return data.urls[0];
}

function FigureImageNodeView({ node, selected, updateAttributes, deleteNode }) {
  const { src, alt, caption, size, align, uploading } = node.attrs;
  const sizeClass = `rte-size-${size || 'full'}`;
  const alignClass = `rte-align-${align || 'center'}`;

  return (
    <NodeViewWrapper
      as="figure"
      className={`rte-figure-node ${sizeClass} ${alignClass}${selected ? ' is-selected' : ''}`}
      data-type="article-figure"
    >
      {uploading ? (
        <div className="rte-figure-uploading" aria-live="polite">
          <span>Uploading image…</span>
        </div>
      ) : (
        <img src={resolveAssetUrl(src)} alt={alt || ''} draggable={false} />
      )}

      {!uploading && (
        <div className="rte-figure-controls" contentEditable={false}>
          <div className="rte-figure-inputs">
            <input
              type="text"
              value={caption || ''}
              placeholder="Image caption (optional)…"
              aria-label="Image caption"
              onChange={(e) => updateAttributes({ caption: e.target.value })}
            />
            <input
              type="text"
              value={alt || ''}
              placeholder="Alt text for accessibility…"
              aria-label="Image alt text"
              onChange={(e) => updateAttributes({ alt: e.target.value })}
            />
          </div>

          <div className="rte-figure-bar">
            <div className="rte-chip-group" role="group" aria-label="Image size">
              <span>Size:</span>
              {[
                { key: 'full', label: 'Full' },
                { key: '50', label: '50%' },
                { key: '33', label: '33%' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`rte-chip${(size || 'full') === opt.key ? ' is-active' : ''}`}
                  onClick={() => updateAttributes({ size: opt.key })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="rte-chip-group" role="group" aria-label="Image alignment">
              <span>Align:</span>
              {[
                { key: 'left', label: 'Left' },
                { key: 'center', label: 'Center' },
                { key: 'right', label: 'Right' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`rte-chip${(align || 'center') === opt.key ? ' is-active' : ''}`}
                  onClick={() => updateAttributes({ align: opt.key })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="rte-chip"
              onClick={deleteNode}
              title="Remove image"
              style={{ color: '#b42318', borderColor: '#f3c6c3' }}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </NodeViewWrapper>
  );
}

const FigureImage = Image.extend({
  name: 'figureImage',
  group: 'block',
  inline: false,
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      caption: { default: '' },
      size: { default: 'full' },
      align: { default: 'center' },
      uploading: { default: false, rendered: false },
      uploadId: { default: null, rendered: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'figure[data-type="article-figure"]',
        getAttrs: (el) => {
          const img = el.querySelector('img');
          if (!img) return false;
          const cap = el.querySelector('figcaption');
          return {
            src: img.getAttribute('src') || '',
            alt: img.getAttribute('alt') || '',
            caption: cap ? cap.textContent || '' : '',
            size: el.getAttribute('data-size') || 'full',
            align: el.getAttribute('data-align') || 'center',
          };
        },
      },
      {
        tag: 'img[src]',
        getAttrs: (el) => {
          if (el.closest('figure[data-type="article-figure"]')) return false;
          return {
            src: el.getAttribute('src') || '',
            alt: el.getAttribute('alt') || '',
            caption: '',
            size: 'full',
            align: 'center',
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const size = HTMLAttributes.size || 'full';
    const align = HTMLAttributes.align || 'center';
    const src = HTMLAttributes.src || '';
    const alt = HTMLAttributes.alt || '';
    const caption = HTMLAttributes.caption || '';

    const children = [
      ['img', { src, alt }],
    ];
    if (caption) {
      children.push(['figcaption', {}, caption]);
    }

    return [
      'figure',
      {
        'data-type': 'article-figure',
        'data-size': size,
        'data-align': align,
        class: `rte-figure rte-size-${size} rte-align-${align}`,
      },
      ...children,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(FigureImageNodeView);
  },
});

function SvgIcon({ children, label }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" title={label}>
      {children}
    </svg>
  );
}

export default function RichTextEditor({ value, onChange, onError }) {
  const fileInputRef = useRef(null);
  const lastHtmlRef = useRef(value || '');
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [colorOpen, setColorOpen] = useState(false);
  const [localError, setLocalError] = useState('');

  const reportError = useCallback((msg) => {
    setLocalError(msg);
    onError?.(msg);
  }, [onError]);

  const handleImageFiles = useCallback(async (editorInstance, files, insertPos = null) => {
    const list = Array.from(files || []).filter((f) => f.type?.startsWith('image/'));
    if (!list.length || !editorInstance) return;

    setLocalError('');
    for (const file of list) {
      if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
        reportError('Only JPG, PNG, and WebP images are allowed.');
        continue;
      }

      const uploadId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const placeholderNode = {
        type: 'figureImage',
        attrs: { uploadId, uploading: true, src: '', alt: '', caption: '', size: 'full', align: 'center' },
      };

      if (typeof insertPos === 'number') {
        editorInstance.chain().focus().insertContentAt(insertPos, placeholderNode).run();
        insertPos = null;
      } else {
        editorInstance.chain().focus().insertContent(placeholderNode).run();
      }

      try {
        const uploadedUrl = await uploadEditorImage(file);
        editorInstance.state.doc.descendants((node, pos) => {
          if (node.type.name === 'figureImage' && node.attrs.uploadId === uploadId) {
            const tr = editorInstance.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              src: uploadedUrl,
              uploading: false,
              uploadId: null,
            });
            editorInstance.view.dispatch(tr);
            return false;
          }
          return true;
        });
      } catch (err) {
        reportError(err.message || 'Image upload failed.');
        editorInstance.state.doc.descendants((node, pos) => {
          if (node.type.name === 'figureImage' && node.attrs.uploadId === uploadId) {
            const tr = editorInstance.state.tr.delete(pos, pos + node.nodeSize);
            editorInstance.view.dispatch(tr);
            return false;
          }
          return true;
        });
      }
    }
  }, [reportError]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: false,
        underline: false,
      }),
      Underline,
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        validate: (href) => Boolean(validateLinkUrl(href)),
      }),
      TextStyle,
      Color,
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      FigureImage,
      Placeholder.configure({
        placeholder: 'Write your article here. Drag and drop or paste images anywhere between paragraphs…',
      }),
    ],
    content: value || '',
    editorProps: {
      handleDrop(view, event) {
        const files = event.dataTransfer?.files;
        if (!files || !files.length) return false;
        const images = Array.from(files).filter((f) => f.type?.startsWith('image/'));
        if (!images.length) return false;
        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        handleImageFiles(editorRef.current, images, coords?.pos ?? null);
        return true;
      },
      handlePaste(view, event) {
        const items = event.clipboardData?.files;
        if (!items || !items.length) return false;
        const images = Array.from(items).filter((f) => f.type?.startsWith('image/'));
        if (!images.length) return false;
        event.preventDefault();
        handleImageFiles(editorRef.current, images, null);
        return true;
      },
    },
    onUpdate({ editor: ed }) {
      const html = ed.getHTML();
      lastHtmlRef.current = html;
      onChange?.(html);
    },
  });

  const editorRef = useRef(editor);
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const incoming = value || '';
    if (incoming !== lastHtmlRef.current && incoming !== editor.getHTML()) {
      lastHtmlRef.current = incoming;
      editor.commands.setContent(incoming, { emitUpdate: false });
    }
  }, [value, editor]);

  function openLinkEditor() {
    if (!editor) return;
    const existing = editor.getAttributes('link')?.href || '';
    setLinkUrl(existing);
    setColorOpen(false);
    setLinkOpen((o) => !o);
  }

  function applyLink(e) {
    e.preventDefault();
    if (!editor) return;
    if (!linkUrl.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const valid = validateLinkUrl(linkUrl);
    if (!valid) {
      reportError('Links must start with http://, https://, or mailto:.');
      return;
    }
    setLocalError('');
    const isMailto = /^mailto:/i.test(valid);
    editor
      .chain()
      .focus()
      .extendMarkRange('link')
      .setLink({
        href: valid,
        target: isMailto ? null : '_blank',
        rel: isMailto ? null : 'noopener noreferrer',
      })
      .run();
    setLinkOpen(false);
  }

  if (!editor) return null;

  const activeColor = editor.getAttributes('textStyle')?.color || '#000000';

  return (
    <div className="rte-shell">
      <div className="rte-toolbar" role="toolbar" aria-label="Article formatting toolbar">
        {/* Marks */}
        <div className="rte-group">
          <button type="button" className={`rte-btn${editor.isActive('bold') ? ' is-active' : ''}`} aria-pressed={editor.isActive('bold')} title="Bold" aria-label="Bold" onClick={() => editor.chain().focus().toggleBold().run()}>
            <strong>B</strong>
          </button>
          <button type="button" className={`rte-btn${editor.isActive('italic') ? ' is-active' : ''}`} aria-pressed={editor.isActive('italic')} title="Italic" aria-label="Italic" onClick={() => editor.chain().focus().toggleItalic().run()}>
            <em>I</em>
          </button>
          <button type="button" className={`rte-btn${editor.isActive('underline') ? ' is-active' : ''}`} aria-pressed={editor.isActive('underline')} title="Underline" aria-label="Underline" onClick={() => editor.chain().focus().toggleUnderline().run()}>
            <span style={{ textDecoration: 'underline' }}>U</span>
          </button>
          <button type="button" className={`rte-btn${editor.isActive('strike') ? ' is-active' : ''}`} aria-pressed={editor.isActive('strike')} title="Strikethrough" aria-label="Strikethrough" onClick={() => editor.chain().focus().toggleStrike().run()}>
            <span style={{ textDecoration: 'line-through' }}>S</span>
          </button>
        </div>

        {/* Headings & Blocks */}
        <div className="rte-group">
          <button type="button" className={`rte-btn${editor.isActive('paragraph') ? ' is-active' : ''}`} aria-pressed={editor.isActive('paragraph')} title="Paragraph" aria-label="Paragraph" onClick={() => editor.chain().focus().setParagraph().run()}>
            P
          </button>
          <button type="button" className={`rte-btn${editor.isActive('heading', { level: 2 }) ? ' is-active' : ''}`} aria-pressed={editor.isActive('heading', { level: 2 })} title="Heading 2" aria-label="Heading 2" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
            H2
          </button>
          <button type="button" className={`rte-btn${editor.isActive('heading', { level: 3 }) ? ' is-active' : ''}`} aria-pressed={editor.isActive('heading', { level: 3 })} title="Heading 3" aria-label="Heading 3" onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
            H3
          </button>
          <button type="button" className={`rte-btn${editor.isActive('bulletList') ? ' is-active' : ''}`} aria-pressed={editor.isActive('bulletList')} title="Bullet list" aria-label="Bullet list" onClick={() => editor.chain().focus().toggleBulletList().run()}>
            <SvgIcon label="Bullet list">
              <circle cx="3" cy="4" r="1" fill="currentColor" /><line x1="6" y1="4" x2="14" y2="4" />
              <circle cx="3" cy="8" r="1" fill="currentColor" /><line x1="6" y1="8" x2="14" y2="8" />
              <circle cx="3" cy="12" r="1" fill="currentColor" /><line x1="6" y1="12" x2="14" y2="12" />
            </SvgIcon>
          </button>
          <button type="button" className={`rte-btn${editor.isActive('orderedList') ? ' is-active' : ''}`} aria-pressed={editor.isActive('orderedList')} title="Numbered list" aria-label="Numbered list" onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            <SvgIcon label="Numbered list">
              <path d="M2 4h2v2M2 10h2l-2 2h2" /><line x1="7" y1="4" x2="14" y2="4" /><line x1="7" y1="8" x2="14" y2="8" /><line x1="7" y1="12" x2="14" y2="12" />
            </SvgIcon>
          </button>
          <button type="button" className={`rte-btn${editor.isActive('blockquote') ? ' is-active' : ''}`} aria-pressed={editor.isActive('blockquote')} title="Blockquote" aria-label="Blockquote" onClick={() => editor.chain().focus().toggleBlockquote().run()}>
            <SvgIcon label="Blockquote">
              <path d="M3 4v8M7 5h6M7 8h5M7 11h6" />
            </SvgIcon>
          </button>
        </div>

        {/* Color & Clear Formatting */}
        <div className="rte-group">
          <button type="button" className={`rte-btn${colorOpen ? ' is-active' : ''}`} aria-expanded={colorOpen} title="Text color" aria-label="Text color" onClick={() => { setLinkOpen(false); setColorOpen((o) => !o); }}>
            <span style={{ borderBottom: `3px solid ${activeColor}`, lineHeight: 1 }}>A</span>
          </button>
          <button type="button" className="rte-btn" title="Clear formatting" aria-label="Clear formatting" onClick={() => editor.chain().focus().unsetColor().unsetAllMarks().clearNodes().run()}>
            Tx
          </button>
        </div>

        {/* Alignment */}
        <div className="rte-group">
          {['left', 'center', 'right', 'justify'].map((align) => (
            <button
              key={align}
              type="button"
              className={`rte-btn${editor.isActive({ textAlign: align }) ? ' is-active' : ''}`}
              aria-pressed={editor.isActive({ textAlign: align })}
              title={`Align ${align}`}
              aria-label={`Align ${align}`}
              onClick={() => editor.chain().focus().setTextAlign(align).run()}
            >
              <SvgIcon label={`Align ${align}`}>
                {align === 'left' && <><line x1="2" y1="4" x2="14" y2="4" /><line x1="2" y1="8" x2="10" y2="8" /><line x1="2" y1="12" x2="13" y2="12" /></>}
                {align === 'center' && <><line x1="2" y1="4" x2="14" y2="4" /><line x1="4" y1="8" x2="12" y2="8" /><line x1="3" y1="12" x2="13" y2="12" /></>}
                {align === 'right' && <><line x1="2" y1="4" x2="14" y2="4" /><line x1="6" y1="8" x2="14" y2="8" /><line x1="3" y1="12" x2="14" y2="12" /></>}
                {align === 'justify' && <><line x1="2" y1="4" x2="14" y2="4" /><line x1="2" y1="8" x2="14" y2="8" /><line x1="2" y1="12" x2="14" y2="12" /></>}
              </SvgIcon>
            </button>
          ))}
        </div>

        {/* Link & Image */}
        <div className="rte-group">
          <button type="button" className={`rte-btn${editor.isActive('link') || linkOpen ? ' is-active' : ''}`} aria-pressed={editor.isActive('link')} title="Insert or edit link" aria-label="Insert or edit link" onClick={openLinkEditor}>
            <SvgIcon label="Link">
              <path d="M6.5 9.5l3-3M5 7l-1.5 1.5a2.1 2.1 0 0 0 3 3L8 10M11 9l1.5-1.5a2.1 2.1 0 0 0-3-3L8 6" />
            </SvgIcon>
          </button>
          <button type="button" className="rte-btn" title="Insert image" aria-label="Insert image" onClick={() => fileInputRef.current?.click()}>
            <SvgIcon label="Insert image">
              <rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.5" cy="6.5" r="1" /><path d="M2.5 11.5l3.5-3 2.5 2 2-1.5 3 2.5" />
            </SvgIcon>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            hidden
            onChange={(e) => {
              handleImageFiles(editor, e.target.files, null);
              e.target.value = '';
            }}
          />
        </div>

        {/* Undo / Redo */}
        <div className="rte-group">
          <button type="button" className="rte-btn" disabled={!editor.can().undo()} title="Undo" aria-label="Undo" onClick={() => editor.chain().focus().undo().run()}>
            <SvgIcon label="Undo"><path d="M4 7H10a3 3 0 0 1 0 6H7M4 7l3-3M4 7l3 3" /></SvgIcon>
          </button>
          <button type="button" className="rte-btn" disabled={!editor.can().redo()} title="Redo" aria-label="Redo" onClick={() => editor.chain().focus().redo().run()}>
            <SvgIcon label="Redo"><path d="M12 7H6a3 3 0 0 0 0 6h3M12 7l-3-3M12 7l-3 3" /></SvgIcon>
          </button>
        </div>
      </div>

      {colorOpen && (
        <div className="rte-popover" role="group" aria-label="Text color picker">
          <div className="rte-swatches">
            {PRESET_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                className="rte-swatch"
                style={{ backgroundColor: c.value }}
                title={c.label}
                aria-label={c.label}
                onClick={() => {
                  editor.chain().focus().setColor(c.value).run();
                  setColorOpen(false);
                }}
              />
            ))}
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem' }}>
            Custom:
            <input
              type="color"
              value={activeColor}
              onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
            />
          </label>
          <button
            type="button"
            className="rte-chip"
            onClick={() => {
              editor.chain().focus().unsetColor().run();
              setColorOpen(false);
            }}
          >
            Reset Color
          </button>
        </div>
      )}

      {linkOpen && (
        <form className="rte-popover" onSubmit={applyLink}>
          <input
            type="text"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://example.org or mailto:team@cghpi.org"
            aria-label="Link URL"
          />
          <button type="submit" className="erp-btn erp-btn-primary">Apply Link</button>
          {editor.isActive('link') && (
            <button
              type="button"
              className="erp-btn"
              onClick={() => {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
                setLinkOpen(false);
              }}
            >
              Remove Link
            </button>
          )}
          <button type="button" className="erp-btn" onClick={() => setLinkOpen(false)}>Cancel</button>
        </form>
      )}

      {localError && (
        <div style={{ padding: '8px 12px', background: '#fef2f2', color: '#991b1b', fontSize: '0.84rem', borderBottom: '1px solid #fecaca' }} role="alert">
          {localError}
        </div>
      )}

      <div
        className="rte-editor-area"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            editor.chain().focus('end').run();
          }
        }}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
