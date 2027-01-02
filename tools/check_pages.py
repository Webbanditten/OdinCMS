#!/usr/bin/env python3
"""Opens the site's public pages and says which ones fail, or show a page with a part left out (Helpers/PageParts.cs).

    python3 tools/check_pages.py                                  the live site
    python3 tools/check_pages.py http://localhost:5080            a local one
    python3 tools/check_pages.py http://localhost:5080 --cookie "name=value"     as a logged-in Habbo
    python3 tools/check_pages.py --weekly-news-from 2027-01-09    also fails when the newest article is 8 days old or more

The last one watches the year's campaigns: each Friday's brings an article, so a week without one means it did not start
(or that the campaigns have run out and the next year has to be filled in).

It starts at the front page and follows the site's own links two steps, so new pages are included by themselves.
It only reads. Exit code 1 when something is wrong.
"""
import argparse, concurrent.futures, datetime, html, re, sys, time, urllib.error, urllib.parse, urllib.request

START = ['/home', '/community', '/news', '/credits', '/help', '/hotel', '/xmas', '/register', '/account', '/iot/go']
SKIP = re.compile(r'^/(client|account/log|api|housekeeping|habbo-imaging|images|c_images|web-gallery|ads|error|error-report|hotel/download)\b'
                  r'|logout|\.(gif|png|jpe?g|css|js|ico|swf|xml|txt)$', re.I)
MOST = 90
MARK = re.compile(r'<!-- cms-part-failed: ([^>]*?) -->')


def fetch(base, path, cookie):
    request = urllib.request.Request(base + urllib.parse.quote(path, safe='/%'), headers={'User-Agent': 'Mozilla/5.0 (page check)'})
    if cookie: request.add_header('Cookie', cookie)
    for attempt in (1, 2):  # one retry: a single hiccup is no fault
        try:
            with urllib.request.urlopen(request, timeout=30) as answer:
                if not answer.headers.get_content_type() == 'text/html': return answer.status, '', answer.url
                return answer.status, answer.read().decode('utf-8', 'replace'), answer.url
        except urllib.error.HTTPError as e:
            if e.code < 500 or attempt == 2: return e.code, '', e.url
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if attempt == 2: return 0, str(e), base + path
        time.sleep(3)


def links(base, page):
    for href in re.findall(r'<a\b[^>]*\bhref="([^"#?]+)', page, re.I):
        url = urllib.parse.urlsplit(urllib.parse.urljoin(base + '/', html.unescape(href).strip()))
        if url.scheme in ('http', 'https') and url.netloc == urllib.parse.urlsplit(base).netloc:
            path = urllib.parse.unquote(url.path).rstrip('/')
            if path and not SKIP.search(path): yield path


def main():
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument('base', nargs='?', default='https://habbo-danmark.com')
    options.add_argument('--cookie')
    options.add_argument('--weekly-news-from', type=datetime.date.fromisoformat)
    options = options.parse_args()
    base = options.base.rstrip('/')
    seen, wrong, turn = {}, [], list(START)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for step in range(3):
            turn = [p for p in dict.fromkeys(turn) if p not in seen][:MOST - len(seen)]
            found = []
            for path, (status, page, _) in zip(turn, pool.map(lambda p: fetch(base, p, options.cookie), turn)):
                seen[path] = status
                if status == 0 or status >= 500: wrong.append(f'{path}: ' + (f'error {status}' if status else f'no answer ({page})'))
                wrong += [f'{path}: {part} is left out, it fails' for part in MARK.findall(page if status else '')]
                if status: found += links(base, page)
            turn = found
    if options.weekly_news_from and options.weekly_news_from <= datetime.date.today():
        dates = [datetime.date(int(y), int(m), int(d)) for d, m, y in re.findall(r'\[(\d\d)-(\d\d)-(\d{4})\]', fetch(base, '/news', options.cookie)[1])]
        if not dates: wrong.append('/news: no dated article found')
        elif (datetime.date.today() - max(dates)).days >= 8: wrong.append(f'/news: the newest article is from {max(dates)}. Did this week\'s campaign start?')
    missing = [p for p, s in seen.items() if s == 404 and p not in START]
    print(f'{base}: {len(seen)} pages opened, {len(wrong)} problems')
    for line in wrong: print('  ' + line)
    if missing: print('  links to pages that do not exist (not counted): ' + ', '.join(missing))
    return 1 if wrong else 0


if __name__ == '__main__':
    sys.exit(main())
