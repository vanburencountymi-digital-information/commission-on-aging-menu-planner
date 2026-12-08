import { NavLink } from 'react-router-dom';
import { Calendar, UtensilsCrossed, CheckSquare, BarChart3, Star, Users, ChefHat, LogOut, Snowflake, Clock, Leaf } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

const PLANNER_NAV = [
  { to: '/',              icon: Calendar,        label: 'Monthly Menu',    end: true },
  { to: '/recipes',       icon: UtensilsCrossed, label: 'Recipes'               },
  { to: '/approval',      icon: CheckSquare,     label: 'RD Approval'           },
  { to: '/nutrition',     icon: BarChart3,       label: 'Nutrition Report'      },
  { to: '/ratings',       icon: Star,            label: 'Client Ratings'        },
  { to: '/frozen-stock',  icon: Snowflake,       label: 'Frozen Stock'          },
  { to: '/repeat-rules',  icon: Clock,           label: 'Repeat Rules'          },
];

const KITCHEN_NAV = [
  { to: '/kitchen',      icon: ChefHat,    label: 'Current Menu',  end: true },
  { to: '/frozen-stock', icon: Snowflake,  label: 'Frozen Stock'              },
];

const ADMIN_NAV = [
  { to: '/admin/users', icon: Users, label: 'User Management' },
];

// Active item: light pill with a green bar on the left. Idle: muted text.
const NAV_ITEM   = 'relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors';
const NAV_ACTIVE = "bg-slate-100 text-slate-900 font-semibold before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-0.5 before:rounded-full before:bg-blue-600 before:content-['']";
const NAV_IDLE   = 'text-slate-300 hover:text-white hover:bg-slate-800';

export default function Sidebar() {
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const isKitchen = user?.role === 'KITCHEN_STAFF';
  const NAV = isKitchen ? KITCHEN_NAV : PLANNER_NAV;

  return (
    <aside className="w-56 bg-slate-900 flex flex-col text-white flex-shrink-0">
      <div className="px-4 py-5 flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-slate-700 flex items-center justify-center flex-shrink-0">
          <Leaf size={17} className="text-slate-100" />
        </div>
        <div className="leading-tight">
          <p className="text-base font-bold tracking-wide">COA</p>
          <p className="text-xs text-slate-300">Menu Planner</p>
        </div>
      </div>

      <nav className="flex-1 px-2 py-2 space-y-1">
        {NAV.map(({ to, icon: Icon, label, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `${NAV_ITEM} ${isActive ? NAV_ACTIVE : NAV_IDLE}`
            }
          >
            <Icon size={15} />
            {label}
          </NavLink>
        ))}

        {isAdmin && (
          <>
            <div className="pt-3 pb-1 px-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Admin</p>
            </div>
            {ADMIN_NAV.map(({ to, icon: Icon, label }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `${NAV_ITEM} ${isActive ? NAV_ACTIVE : NAV_IDLE}`
                }
              >
                <Icon size={15} />
                {label}
              </NavLink>
            ))}
          </>
        )}
      </nav>

      {user && (
        <div className="px-4 py-4 border-t border-slate-800">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center text-sm font-semibold flex-shrink-0">
              {user.name?.[0]?.toUpperCase() ?? '?'}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{user.name}</p>
              <p className="text-xs text-slate-400 truncate">{user.role.replaceAll('_', ' ').toLowerCase()}</p>
            </div>
          </div>
          <button
            onClick={logout}
            className="flex items-center gap-2 text-xs text-slate-400 hover:text-white transition-colors"
          >
            <LogOut size={13} />
            Log out
          </button>
        </div>
      )}
    </aside>
  );
}
