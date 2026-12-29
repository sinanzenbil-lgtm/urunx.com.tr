import { getSql } from './db';
import { requireSession } from './session';
import { effectiveMenuRoutes } from './route-access';
import type { AdminRole } from '@/types';

// Yetki, oturumdaki üye kimliğiyle veritabanından okunur. Menülerin tamamı açık olsa da admin olunmaz.
export async function getMemberAccess() {
    const { userId } = await requireSession();
    const [member] = await getSql()`
        SELECT menu_routes, admin_role FROM members WHERE id = ${userId}
    `;
    if (!member || !Array.isArray(member.menu_routes)) throw new Error('unauthorized');
    const role: AdminRole = member.admin_role === 'owner' || member.admin_role === 'admin'
        ? member.admin_role : 'member';
    const routes = effectiveMenuRoutes({ companyName: '', menuRoutes: member.menu_routes });
    return {
        userId, role, routes,
        canViewDifferences: role !== 'member' && routes.includes('sayim'),
        canManageAdmins: role === 'owner',
    };
}
