using System;
using System.Net;
using System.Threading.Tasks;
using KeplerCMS.Data.Models;
using Microsoft.AspNetCore.Html;
using Microsoft.AspNetCore.Mvc.Rendering;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace KeplerCMS.Helpers
{
    /// <summary>
    /// The parts of a CMS page (its boxes, the promos, the ads), each on its own: one that fails is left out and logged,
    /// and the rest of the page is shown. On 2026-12-28 one gift without furniture broke the Christmas calendar box, and with
    /// it the whole front page, for 19 hours.
    /// </summary>
    public static class PageParts
    {
        /// <summary>In the page where a part was left out; tools/check_pages.py looks for it.</summary>
        public const string FailedMark = "cms-part-failed";

        public static Task<IHtmlContent> PageBox(this IHtmlHelper html, Containers box) =>
            html.PagePart("~/Views/Shared/Containers/Container.cshtml", box, $"box {box.Id}", box);

        public static Task<IHtmlContent> PagePart(this IHtmlHelper html, string view, object model, string what) =>
            html.PagePart(view, model, what, null);

        private static async Task<IHtmlContent> PagePart(this IHtmlHelper html, string view, object model, string what, Containers box)
        {
            try
            {
                return await html.PartialAsync(view, model, html.ViewData);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                var http = html.ViewContext.HttpContext;
                http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(PageParts).FullName)
                    .LogError(e, "Left out of {Path}: {Part} failed", http.Request.Path, what);

                var mark = $"<!-- {FailedMark}: {what} -->";
                // Staff who may edit pages see that something is missing; in edit mode the box keeps its tools.
                if (html.ViewData["cmsCanEdit"] as bool? != true) return new HtmlString(mark);
                var name = box == null ? what : $"{what} \"{box.Title}\"";
                var note = "<div style=\"margin: 4px; padding: 6px 8px; border: 2px solid #c00; background: #fff; color: #000;\">"
                    + $"<strong>{WebUtility.HtmlEncode(name)}</strong> can't be shown: it fails with an error. Visitors don't see this note, "
                    + "only that it is missing. The CMS log says why.</div>";
                if (box != null && html.ViewData["cmsEdit"] as bool? == true)
                    note = $"<div class=\"cms-box\" data-cms-box=\"{box.Id}\" data-cms-column=\"{box.Column}\" data-cms-state=\"\" "
                        + $"data-cms-title=\"{WebUtility.HtmlEncode(box.Title)}\">{note}</div>";
                return new HtmlString(mark + note);
            }
        }
    }
}
