// Bóc nội dung bài báo trên máy chủ (jsdom); quy tắc nằm ở site/bocbai.js, dùng chung với app.
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { extractDoc } from '../site/bocbai.js';

export function extract(html, url) {
  const virtualConsole = new VirtualConsole();               // tắt cảnh báo CSS của jsdom
  return extractDoc(new JSDOM(html, { url, virtualConsole }).window.document, url, Readability, h => new JSDOM(h).window.document);
}
