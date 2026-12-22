"use client";

import Link from "next/link";
import { Fragment } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { NAV_ITEMS } from "@/constants/navigation";

// Path -> label. Filtered shortcuts such as "/dashboard/users?role=CUSTOMER" share
// a path with the main page, so the first (unfiltered) entry wins.
const LABELS_BY_PATH = new Map();
for (const item of NAV_ITEMS) {
  const path = item.href.split("?")[0];
  if (!LABELS_BY_PATH.has(path)) LABELS_BY_PATH.set(path, item.label);
}

function prettify(segment) {
  const text = decodeURIComponent(segment).replace(/[-_]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Builds breadcrumb entries for a pathname such as "/dashboard/users/abc".
 * Dynamic segments (ids) are shown as "Details". Several dynamic segments in a
 * row (e.g. /dashboard/role-requests/<user id>/RIDER) make ONE "Details" crumb,
 * because the partial paths between them are not pages.
 * @param {string} pathname
 * @returns {{ href: string, label: string }[]}
 */
export function buildBreadcrumbs(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  const crumbs = [];
  let path = "";
  segments.forEach((segment, index) => {
    path += `/${segment}`;
    const known = LABELS_BY_PATH.get(path);
    const isDynamic = !known && index >= 2;
    const isLast = index === segments.length - 1;
    if (isDynamic && !isLast && !LABELS_BY_PATH.has(`${path}/${segments[index + 1]}`)) return;
    crumbs.push({ href: path, label: known ?? (isDynamic ? "Details" : prettify(segment)) });
  });
  return crumbs;
}

/** @param {{ pathname: string }} props */
export function Breadcrumbs({ pathname }) {
  const crumbs = buildBreadcrumbs(pathname);
  if (crumbs.length === 0) return null;

  return (
    <Breadcrumb>
      <BreadcrumbList>
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <Fragment key={crumb.href}>
              {index > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {last ? (
                  <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={crumb.href}>{crumb.label}</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
