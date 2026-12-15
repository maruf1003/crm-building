from rest_framework import serializers

from .models import User


class MeSerializer(serializers.ModelSerializer):
    full_name = serializers.SerializerMethodField()
    can_write = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = ("id", "username", "full_name", "first_name", "last_name", "email", "phone", "role", "can_write", "client")
        read_only_fields = fields

    def get_full_name(self, obj) -> str:
        return str(obj)


class UserShortSerializer(serializers.ModelSerializer):
    full_name = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ("id", "username", "full_name", "role")

    def get_full_name(self, obj) -> str:
        return str(obj)


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField(write_only=True, style={"input_type": "password"})


class TokenSerializer(serializers.Serializer):
    access = serializers.CharField()
    user = MeSerializer()
