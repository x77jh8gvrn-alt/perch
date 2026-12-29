use quick_xml::events::Event;
use quick_xml::Reader;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FeedItem {
    pub title: String,
    pub link: String,
    pub published: Option<String>,
    pub summary: String,
}

fn local_name(name: &[u8]) -> String {
    let s = String::from_utf8_lossy(name).to_lowercase();
    s.rsplit(':').next().unwrap_or(&s).to_string()
}

fn clean(text: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in text.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let decoded = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Parses RSS 2.0 and Atom feeds into a flat list of items.
pub fn parse(xml: &str) -> Result<Vec<FeedItem>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut items = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut current: Option<FeedItem> = None;
    let mut in_item = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "item" || name == "entry" {
                    in_item = true;
                    current = Some(FeedItem { title: String::new(), link: String::new(), published: None, summary: String::new() });
                }
                if in_item && name == "link" {
                    if let Some(item) = current.as_mut() {
                        for attr in e.attributes().flatten() {
                            if local_name(attr.key.as_ref()) == "href" && item.link.is_empty() {
                                item.link = String::from_utf8_lossy(&attr.value).into_owned();
                            }
                        }
                    }
                }
                stack.push(name);
            }
            Ok(Event::Empty(e)) => {
                let name = local_name(e.name().as_ref());
                if in_item && name == "link" {
                    if let Some(item) = current.as_mut() {
                        for attr in e.attributes().flatten() {
                            if local_name(attr.key.as_ref()) == "href" && item.link.is_empty() {
                                item.link = String::from_utf8_lossy(&attr.value).into_owned();
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(t)) => {
                if in_item {
                    let text = t.unescape().map(|c| c.into_owned()).unwrap_or_default();
                    if let (Some(item), Some(tag)) = (current.as_mut(), stack.last()) {
                        match tag.as_str() {
                            "title" => item.title.push_str(&text),
                            "link" => {
                                if item.link.is_empty() {
                                    item.link = text.trim().to_string();
                                }
                            }
                            "pubdate" | "published" | "updated" | "date" => {
                                if item.published.is_none() {
                                    item.published = Some(text.trim().to_string());
                                }
                            }
                            "description" | "summary" | "content" => {
                                if item.summary.is_empty() {
                                    item.summary = clean(&text);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::CData(t)) => {
                if in_item {
                    let text = String::from_utf8_lossy(t.as_ref()).into_owned();
                    if let (Some(item), Some(tag)) = (current.as_mut(), stack.last()) {
                        match tag.as_str() {
                            "title" => item.title.push_str(&text),
                            "description" | "summary" | "content" => {
                                if item.summary.is_empty() {
                                    item.summary = clean(&text);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                stack.pop();
                if name == "item" || name == "entry" {
                    in_item = false;
                    if let Some(mut item) = current.take() {
                        item.title = clean(&item.title);
                        if item.summary.chars().count() > 400 {
                            item.summary = item.summary.chars().take(400).collect::<String>() + "…";
                        }
                        items.push(item);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("feed parse error: {e}")),
            _ => {}
        }
    }
    Ok(items)
}

pub async fn fetch(url: &str) -> Result<Vec<FeedItem>, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("feed URL must start with http:// or https://".into());
    }
    let client = reqwest::Client::builder()
        .user_agent("Notegami/0.1 (+https://github.com/x77jh8gvrn-alt/perch)")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let body = client
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    parse(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rss() {
        let xml = r#"<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
          <item><title>Hello &amp; welcome</title><link>https://example.com/a</link><pubDate>Thu, 25 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>Body text</p>]]></description></item>
        </channel></rss>"#;
        let items = parse(xml).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Hello & welcome");
        assert_eq!(items[0].link, "https://example.com/a");
        assert_eq!(items[0].summary, "Body text");
        assert!(items[0].published.is_some());
    }

    #[test]
    fn parses_atom() {
        let xml = r#"<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title>
          <entry><title>Atom entry</title><link href="https://example.com/b"/><updated>2026-12-25T10:00:00Z</updated><summary>Sum</summary></entry>
        </feed>"#;
        let items = parse(xml).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Atom entry");
        assert_eq!(items[0].link, "https://example.com/b");
        assert_eq!(items[0].published.as_deref(), Some("2026-12-25T10:00:00Z"));
    }
}
