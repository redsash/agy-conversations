import type {
  ConversationDetail,
  DistillResponse,
  EdgeKind,
  GraphEdge,
  HandoffResponse,
  NodePoint,
  OverviewResponse,
  Priority,
  SearchResult
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {})
    }
  });
  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text };
    }
  }
  if (!res.ok) {
    const errMsg =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export const api = {
  overview(): Promise<OverviewResponse> {
    return request<OverviewResponse>('/api/overview');
  },

  conversation(id: string): Promise<ConversationDetail> {
    return request<ConversationDetail>(`/api/conversations/${encodeURIComponent(id)}`);
  },

  search(query: string): Promise<{ query: string; results: SearchResult[] }> {
    return request(`/api/search?q=${encodeURIComponent(query)}`);
  },

  updateConversation(
    id: string,
    patch: {
      status?: string | null;
      priority?: Priority;
      summary?: string;
      notes?: string;
      tags?: string[];
    }
  ): Promise<ConversationDetail> {
    return request<ConversationDetail>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  },

  addNext(id: string, text: string): Promise<ConversationDetail> {
    return request<ConversationDetail>(`/api/conversations/${encodeURIComponent(id)}/next`, {
      method: 'POST',
      body: JSON.stringify({ text })
    });
  },

  updateNext(
    id: string,
    itemId: string,
    patch: { done?: boolean; text?: string }
  ): Promise<ConversationDetail> {
    return request<ConversationDetail>(
      `/api/conversations/${encodeURIComponent(id)}/next/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    );
  },

  deleteNext(id: string, itemId: string): Promise<ConversationDetail> {
    return request<ConversationDetail>(
      `/api/conversations/${encodeURIComponent(id)}/next/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    );
  },

  acceptSuggested(id: string, text?: string): Promise<ConversationDetail> {
    return request<ConversationDetail>(
      `/api/conversations/${encodeURIComponent(id)}/next/accept-suggested`,
      {
        method: 'POST',
        body: JSON.stringify(text ? { text } : {})
      }
    );
  },

  runDigest(id: string, model?: string): Promise<ConversationDetail> {
    return request<ConversationDetail>(`/api/conversations/${encodeURIComponent(id)}/digest`, {
      method: 'POST',
      body: JSON.stringify(model ? { model } : {})
    });
  },

  queueEngLog(id: string, force = true): Promise<ConversationDetail> {
    return request<ConversationDetail>(`/api/conversations/${encodeURIComponent(id)}/log-queue`, {
      method: 'POST',
      body: JSON.stringify({ force })
    });
  },

  distillEngLog(
    id: string,
    opts?: { model?: string; sync_rules?: boolean }
  ): Promise<DistillResponse> {
    return request<DistillResponse>(`/api/conversations/${encodeURIComponent(id)}/distill`, {
      method: 'POST',
      body: JSON.stringify({
        ...(opts?.model ? { model: opts.model } : {}),
        sync_rules: opts?.sync_rules ?? true
      })
    });
  },

  closeEngLogThread(
    entryId: string,
    text: string,
    note?: string
  ): Promise<{ status: string; result: unknown }> {
    return request('/api/eng-log/threads/close', {
      method: 'POST',
      body: JSON.stringify({ entry_id: entryId, text, note: note ?? '' })
    });
  },

  buildHandoff(
    id: string,
    body: {
      kind: 'handoff' | 'branch';
      model?: string;
      effort?: string;
      mode?: string;
      dir?: string;
      focus?: string;
      next_ids?: string[];
      include_eng_log?: boolean;
    }
  ): Promise<HandoffResponse> {
    return request<HandoffResponse>(`/api/conversations/${encodeURIComponent(id)}/handoff`, {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },

  createLink(body: {
    from: string;
    to: string;
    kind: EdgeKind;
    label?: string;
  }): Promise<{ edge: GraphEdge }> {
    return request('/api/links', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },

  deleteLink(body: { id?: string; from?: string; to?: string; kind?: string }): Promise<{ removed: number }> {
    return request('/api/links', {
      method: 'DELETE',
      body: JSON.stringify(body)
    });
  },

  updateGraphLayout(body: {
    positions: Record<string, NodePoint | null>;
    replace?: boolean;
  }): Promise<{ graph_layout: Record<string, NodePoint> }> {
    return request('/api/graph/layout', {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
  }
};
