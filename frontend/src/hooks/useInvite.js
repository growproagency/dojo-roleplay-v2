import { useQuery, useMutation } from '@tanstack/react-query';
import { invitesApi } from '../api/invites.api';

export function useInvitePreview(token) {
  return useQuery({
    queryKey: ['invite', token],
    queryFn: () => invitesApi.preview(token).then(r => r.data),
    enabled: !!token,
  });
}

export function useAcceptInvite() {
  return useMutation({
    mutationFn: ({ token, data }) => invitesApi.accept(token, data),
  });
}

// Emails the invitee a fresh sign-in link (sent by Supabase through Resend).
export function useSendInviteAccessLink() {
  return useMutation({
    mutationFn: (token) => invitesApi.sendAccessLink(token),
  });
}
