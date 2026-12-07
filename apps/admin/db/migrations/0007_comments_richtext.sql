-- 0007_comments_richtext.sql — 评论/留言支持 Markdown（blog-sp0）
-- body 保留用户提交的原始 Markdown；body_html 保存清洗后的安全 HTML。
-- 旧数据回填：整体 HTML 转义 → 空行分段包 <p> → 换行转 <br>。

ALTER TABLE comments ADD COLUMN body_html TEXT NOT NULL DEFAULT '';
ALTER TABLE guestbook ADD COLUMN body_html TEXT NOT NULL DEFAULT '';

-- comments 回填
UPDATE comments SET body_html = body;
UPDATE comments SET body_html = replace(body_html, char(13), '');
UPDATE comments SET body_html = replace(body_html, '&', '&amp;');
UPDATE comments SET body_html = replace(body_html, '<', '&lt;');
UPDATE comments SET body_html = replace(body_html, '>', '&gt;');
UPDATE comments SET body_html = replace(body_html, '"', '&quot;');
UPDATE comments SET body_html = replace(body_html, '''', '&#39;');
UPDATE comments SET body_html = replace(body_html, char(10) || char(10), '</p><p>');
UPDATE comments SET body_html = replace(body_html, char(10), '<br>');
UPDATE comments SET body_html = '<p>' || body_html || '</p>';

-- guestbook 回填
UPDATE guestbook SET body_html = body;
UPDATE guestbook SET body_html = replace(body_html, char(13), '');
UPDATE guestbook SET body_html = replace(body_html, '&', '&amp;');
UPDATE guestbook SET body_html = replace(body_html, '<', '&lt;');
UPDATE guestbook SET body_html = replace(body_html, '>', '&gt;');
UPDATE guestbook SET body_html = replace(body_html, '"', '&quot;');
UPDATE guestbook SET body_html = replace(body_html, '''', '&#39;');
UPDATE guestbook SET body_html = replace(body_html, char(10) || char(10), '</p><p>');
UPDATE guestbook SET body_html = replace(body_html, char(10), '<br>');
UPDATE guestbook SET body_html = '<p>' || body_html || '</p>';
