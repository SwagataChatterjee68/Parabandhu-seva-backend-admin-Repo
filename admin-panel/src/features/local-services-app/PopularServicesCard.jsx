"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listServices, serviceCatalogKeys } from "@/lib/api/services";
import { MAX_POPULAR } from "./app-content-schema";

/** The chosen services in app order, and a search to add more. `list` is a useFieldArray result. */
export function PopularServicesCard({ list, disabled, canEdit }) {
  const searchId = useId();
  const [q, setQ] = useState("");
  const params = { q: q.trim() || undefined, status: "ACTIVE", isPublished: true, sort: "name_asc", page: 1, pageSize: 10 };
  const search = useQuery({
    queryKey: serviceCatalogKeys.list(params),
    queryFn: ({ signal }) => listServices(params, signal),
    enabled: canEdit,
    placeholderData: (previous) => previous,
  });
  const chosen = new Set(list.fields.map((f) => f.publicId));
  const results = (search.data?.items ?? []).filter((s) => !chosen.has(s.publicId));
  const full = list.fields.length >= MAX_POPULAR;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Popular services</CardTitle>
        <CardDescription>
          Shown in this order on the Local Services home screen. If you choose none, the app shows the most booked services.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-2">
        <div>
          {list.fields.length === 0 && <p className="text-sm text-muted-foreground">None chosen: the app shows the most booked services.</p>}
          <ol aria-label="Chosen services" className="space-y-2">
            {list.fields.map((service, index) => (
              <li key={service.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <span className="w-5 text-muted-foreground tabular-nums">{index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{service.name}</span>
                  {service.categoryName && <span className="block truncate text-xs text-muted-foreground">{service.categoryName}</span>}
                </span>
                {!service.visible && <Badge variant="outline">Hidden in app</Badge>}
                {canEdit && (
                  <span className="flex">
                    <Button type="button" variant="ghost" size="icon" aria-label={`Move ${service.name} up`} disabled={disabled || index === 0} onClick={() => list.move(index, index - 1)}>
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${service.name} down`}
                      disabled={disabled || index === list.fields.length - 1}
                      onClick={() => list.move(index, index + 1)}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${service.name}`} disabled={disabled} onClick={() => list.remove(index)}>
                      <X className="size-4" aria-hidden="true" />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>

        {canEdit && (
          <div className="grid content-start gap-2">
            <Label htmlFor={searchId}>Add a service</Label>
            <Input
              id={searchId}
              value={q}
              maxLength={100}
              autoComplete="off"
              placeholder="Search published services"
              onChange={(e) => setQ(e.target.value)}
              // Enter must not submit the page's form.
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            />
            {full && <p className="text-xs text-muted-foreground">You can choose at most {MAX_POPULAR} services.</p>}
            {search.isError && <p className="text-xs text-destructive">Could not load the services.</p>}
            {search.isSuccess && results.length === 0 && <p className="text-xs text-muted-foreground">No other published service found.</p>}
            <ul aria-label="Services to add" className="space-y-1">
              {results.map((s) => (
                <li key={s.publicId}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full justify-start"
                    disabled={disabled || full}
                    onClick={() => list.append({ publicId: s.publicId, name: s.name, categoryName: s.category?.name ?? null, visible: true })}
                  >
                    <Plus className="mr-1.5 size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">Add {s.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
