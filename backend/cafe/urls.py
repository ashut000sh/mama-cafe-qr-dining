from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("manager/categories", views.CategoryViewSet, basename="category")
router.register("manager/menu-items", views.MenuItemViewSet, basename="menu-item")
router.register("tables", views.DiningTableViewSet, basename="table")
router.register("staff/sessions", views.SessionViewSet, basename="session")
router.register("manager/payment-exceptions", views.PaymentExceptionViewSet, basename="payment-exception")
router.register("manager/staff", views.StaffUserViewSet, basename="staff-user")

urlpatterns = [
    path("config/", views.config_view),
    path("public/tables/", views.public_tables_view),
    # auth
    path("auth/login/", views.LoginView.as_view()),
    path("auth/me/", views.MeView.as_view()),
    path("auth/logout/", views.LogoutView.as_view()),
    # diner
    path("t/<str:token>/menu/", views.TableMenuView.as_view()),
    path("t/<str:token>/session/", views.TableSessionView.as_view()),
    path("session/", views.MySessionView.as_view()),
    path("orders/", views.DinerOrderView.as_view()),
    path("orders/<int:pk>/", views.OrderDetailView.as_view()),
    path("orders/<int:pk>/status/", views.OrderStatusView.as_view()),
    path("payments/initiate/", views.PaymentInitiateView.as_view()),
    path("payments/verify/", views.PaymentVerifyView.as_view()),
    path("payments/mock-checkout/", views.MockCheckoutView.as_view()),
    # staff
    path("kitchen/orders/", views.KitchenOrdersView.as_view()),
    path("staff/orders/", views.StaffOrderView.as_view()),
    path("staff/menu/", views.StaffMenuView.as_view()),
    path("manager/report/", views.ReportView.as_view()),
    path("", include(router.urls)),
]
