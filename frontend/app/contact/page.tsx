import { List, ListItem, Text } from '@mantine/core';
import type { Metadata } from 'next';
import { ContactEmail, LegalPage, LegalSection, requireLegalPages } from '@/components/LegalPage';
import { TextLink } from '@/components/TextLink';
import { ACCOUNT_ROUTE, LEGAL_CONFIG, legalPageMetadata } from '@/lib/legal';
import { withAbsoluteTitle } from '@/lib/pageMetadata';

// ============================================================================
// DRAFT -- REVIEW BEFORE PUBLISHING. The operator contact point (LEG-2) and
// the Online Safety Act 2023 reporting and complaints route (LEG-12,
// ss. 20-21). The inboxes in LEGAL_CONFIG.CONTACT_EMAIL
// and LEGAL_CONFIG.FEEDBACK_EMAIL, if that is set, must be monitored.
// ============================================================================

// Reads the legal-pages flags per request (see lib/legal.ts).
export const dynamic = 'force-dynamic';

const FEEDBACK_SUBJECT = 'Distant Signal feedback';

export function generateMetadata(): Metadata {
  return withAbsoluteTitle(
    legalPageMetadata(
      'Contact',
      'How to send Distant Signal feedback, report content or make a privacy request.',
      '/contact',
    ),
  );
}

export default function ContactPage() {
  const mode = requireLegalPages();
  return (
    <LegalPage draft={mode === 'preview'} title="Contact">
      <Text>
        Distant Signal is run by {LEGAL_CONFIG.OPERATOR_NAME}. Email <ContactEmail /> for any of the following
        {LEGAL_CONFIG.FEEDBACK_EMAIL === undefined ? '.' : ', except feedback, which has its own address.'}
      </Text>

      {/* First: "Send feedback" in the menus and the footer opens this page
          (`FEEDBACK_DESTINATION`, lib/navLinks.ts). */}
      <LegalSection title="Send feedback">
        <Text>
          Tell us what looks wrong, what is hard to use or what you would like to see:{' '}
          <ContactEmail address={LEGAL_CONFIG.FEEDBACK_EMAIL} subject={FEEDBACK_SUBJECT} purpose="to send feedback" />.
          If a train, line or station looks wrong, say which one and when you looked.
        </Text>
      </LegalSection>

      <LegalSection title="Report content">
        <Text>
          To report content you think is illegal or breaks our{' '}
          <TextLink href="/terms" underline="always" inline>
            terms
          </TextLink>
          , such as a group name, a shared journey or a display name, email us with where it is and what the problem is.
          The same address handles complaints about how we dealt with a report.
        </Text>
      </LegalSection>

      <LegalSection title="Privacy requests">
        <List size="sm" spacing={4}>
          <ListItem>
            You can download or delete your data yourself on your{' '}
            <TextLink href={ACCOUNT_ROUTE} underline="always" inline>
              account page
            </TextLink>
            .
          </ListItem>
          <ListItem>
            To complain about how we handle your data (we acknowledge within 30 days), or for any other request, see the{' '}
            <TextLink href="/privacy" underline="always" inline>
              privacy notice
            </TextLink>{' '}
            and email us.
          </ListItem>
        </List>
      </LegalSection>

      <LegalSection title="Accessibility and everything else">
        <Text>
          If something on the site is hard to use, or you have any other question, email us and tell us what you need.
          We reply as soon as we can, normally within 10 working days. Distant Signal is run by one person, so there may
          be gaps. Privacy requests have their own deadlines, set out in the privacy notice. See also our{' '}
          <TextLink href="/accessibility" underline="always" inline>
            accessibility statement
          </TextLink>
          .
        </Text>
      </LegalSection>
    </LegalPage>
  );
}
